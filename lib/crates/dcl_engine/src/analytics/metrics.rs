use std::sync::{
    atomic::{AtomicI32, Ordering},
    Arc,
};

use chrono::{DateTime, Utc};
use dcl_core::analytics::{install_attribution::Reading, queue::EventQueue};
use dcl_core::platform::{self, DeviceInfo};
use godot::{
    classes::{Input, InputEvent, Os, RenderingServer, Time, Timer},
    prelude::*,
};

use crate::godot_classes::dcl_global::DclGlobal;

use super::{
    data_definition::{
        SegmentEvent, SegmentEventAcceptFriend, SegmentEventAppOpened,
        SegmentEventAttestationAttempt, SegmentEventAttestationSessionCacheLoaded,
        SegmentEventBlockUser, SegmentEventChatMessageSent, SegmentEventClickButton,
        SegmentEventCommonExplorerFields, SegmentEventExplorerMoveToParcel,
        SegmentEventFirebaseInit, SegmentEventGuestWalletCreation,
        SegmentEventIosStoreKitEnvironment, SegmentEventLoading, SegmentEventPulseDisconnected,
        SegmentEventPushOpened, SegmentEventRequestFriend, SegmentEventRequestResult,
        SegmentEventReviewPrompted, SegmentEventSceneLocaleRequested, SegmentEventScreenViewed,
        SegmentEventSystemInfoReport, SegmentEventUnfriend,
    },
    frame::Frame,
    input_activity::{InputActivity, InputKind},
    install_attribution::InstallAttribution,
};

#[derive(Clone, Copy)]
enum MobilePlatform {
    Ios,
    Android,
}

#[derive(GodotClass)]
#[class(base=Node)]
pub struct Metrics {
    // Frame metrics
    frame: Frame,
    // Kinds of input the player used, sent with the frame metrics
    input_activity: InputActivity,
    frames_until_joystick_check: u32,

    // Events waiting to ship, the user/session fields they carry and the batching
    queue: EventQueue,

    // Which mobile platform is available (checked once at ready)
    mobile_platform: Option<MobilePlatform>,
    // Static mobile device info (fetched once at ready)
    device_info: Option<DeviceInfo>,

    // Debug level: 0=disabled, 1=enabled (full JSON output)
    debug_level: u8,

    // Install attribution tracker (Android only, None when not applicable or already sent)
    install_attribution: Option<InstallAttribution>,
    // Campaign token the attribution resolved to, read by GDScript after the event fires
    resolved_campaign_token: String,

    // Consent gate. While the user has not accepted the EULA, events are queued in `self.events`
    // but never serialized or shipped (neither to Segment nor to Firebase).
    eula_accepted: bool,

    // Set to true once the `Firebase Init` Segment event is queued: it goes out once per session.
    firebase_init_queued: bool,

    // Reference to the periodic flush timer, kept so GDScript can adjust the interval at runtime
    // (e.g. shorter cadence outside Discover so events ship faster, longer inside Discover where
    // many events batch nicely).
    flush_timer: Option<Gd<Timer>>,

    // Android PSS in MB (-1 = unknown), refreshed off the engine thread: getMobileMetrics walks
    // /proc/self/smaps on the calling thread (~100 ms on an A54).
    android_pss_mb: Arc<AtomicI32>,

    base: Base<Node>,
}

// Default flush cadence used outside the lobby. The lobby overrides this to a snappier 2s via
// set_flush_interval so onboarding/auth events ship fast; the rest of the app batches at 10s.
const DEFAULT_FLUSH_INTERVAL_SECONDS: f64 = 10.0;
const MIN_FLUSH_INTERVAL_SECONDS: f64 = 0.5;
// A joystick hold lasts far longer than this, so checking less often misses none.
const JOYSTICK_CHECK_INTERVAL_FRAMES: u32 = 10;

fn now_ms() -> u64 {
    Time::singleton().get_ticks_msec()
}

#[godot_api]
impl INode for Metrics {
    fn init(base: Base<Node>) -> Self {
        Self {
            queue: EventQueue::new("".into(), "".into(), common_fields("".into())),
            frame: Frame::new(),
            input_activity: InputActivity::default(),
            frames_until_joystick_check: 0,
            mobile_platform: None,
            device_info: None,
            debug_level: 0,
            install_attribution: None,
            resolved_campaign_token: String::new(),
            eula_accepted: false,
            firebase_init_queued: false,
            flush_timer: None,
            android_pss_mb: Arc::new(AtomicI32::new(-1)),
            base,
        }
    }

    fn ready(&mut self) {
        let mut timer = Timer::new_alloc();
        timer.set_wait_time(DEFAULT_FLUSH_INTERVAL_SECONDS);
        timer.set_one_shot(false);
        timer.set_autostart(true);

        let this = self.to_gd();
        timer
            .signals()
            .timeout()
            .connect_other(&this, |this: &mut Self| this.timer_timeout());

        self.base_mut().add_child(&timer.clone().upcast::<Node>());
        self.flush_timer = Some(timer);

        // The window signal, not `input`: it also sees the events another node marks as handled.
        if let Some(root) = self.base().get_tree().get_root() {
            root.signals()
                .window_input()
                .connect_other(&self.to_gd(), Self::on_window_input);
        }

        // A native host registered the device readings: this is a phone.
        if let Some(device) = platform::device() {
            self.mobile_platform = Some(if cfg!(target_os = "ios") {
                MobilePlatform::Ios
            } else {
                MobilePlatform::Android
            });
            self.device_info = Some(device.info());
            if matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
                refresh_pss_in_background(self.android_pss_mb.clone());
            }
        }

        // Seed the Firebase user id and a `session_id` user property so every later Firebase
        // event (SDK auto-events like session_start / screen_view included) carries both: that is
        // the Firebase → Segment pivot. `Firebase Init` is queued once the app instance id resolves.
        if let Some(marketing) = platform::marketing() {
            marketing.set_user_id(&self.queue.user_id);
            marketing.set_user_property("session_id", &self.queue.common.session_id);
        }
    }

    fn process(&mut self, delta: f64) {
        // Polled: a finger holding the joystick still sends no events while the avatar walks.
        if self.frames_until_joystick_check == 0 {
            self.frames_until_joystick_check = JOYSTICK_CHECK_INTERVAL_FRAMES;
            let movement =
                Input::singleton().get_vector("ia_left", "ia_right", "ia_forward", "ia_backward");
            if movement != Vector2::ZERO {
                self.input_activity.mark(InputKind::Joystick, now_ms());
            }
        }
        self.frames_until_joystick_check -= 1;

        // frame.process() returns Some only when 1000 frames have been collected
        if let Some(mut frame_data) = self.frame.process(1000.0 * delta as f32) {
            // Enrich the event with mobile/device/network data
            self.populate_event_metrics(&mut frame_data);
            if let SegmentEvent::PerformanceMetrics(metrics) = &mut frame_data {
                self.input_activity.report(now_ms(), metrics);
            }
            self.queue_event("Performance Metrics", frame_data);
        }
    }
}

#[godot_api]
impl Metrics {
    /// Queues the Segment `Firebase Init` linking event once Firebase resolved the app instance
    /// id. Polled on the flush timer.
    fn poll_firebase_init(&mut self) {
        if self.firebase_init_queued {
            return;
        }
        let Some(id) = platform::marketing()
            .map(|marketing| marketing.app_instance_id())
            .filter(|id| !id.is_empty())
        else {
            return;
        };
        self.firebase_init_queued = true;
        let event = SegmentEvent::FirebaseInit(SegmentEventFirebaseInit {
            firebase_user_id: id,
        });
        self.queue_event("Firebase Init", event);
    }

    #[func]
    fn timer_timeout(&mut self) {
        // Polled BEFORE the consent gate on purpose: this only reads local state and queues,
        // nothing leaves the device until the gated send below. Behind the gate the sources
        // would go unread until the user taps through and their own deadlines had expired.
        self.poll_install_attribution();
        self.poll_firebase_init();

        // Consent gate: never ship anything until the user has accepted the EULA. Events keep
        // accumulating in `self.events` and will flow through once the gate opens.
        if !self.eula_accepted {
            return;
        }

        self.send_events(false);
    }

    /// Polls both attribution mechanisms (Android only, auto-completes once settled) and
    /// queues the resulting event. Queuing is not sending — the consent gate still decides
    /// when anything leaves the device.
    fn poll_install_attribution(&mut self) {
        let Some(ref mut attribution) = self.install_attribution else {
            return;
        };
        let marketing = platform::marketing();
        let ga4f = marketing.and_then(|m| reading_of(&m.deferred_deep_link()));
        let referrer = marketing.and_then(|m| reading_of(&m.install_referrer()));
        let event = attribution.poll(ga4f, referrer);
        // Dropped on `is_done`, not on there being an event: two settle paths legitimately
        // have nothing to report, and leaving the tracker in place there would report
        // attribution as forever-pending to everything waiting on it.
        let settled = attribution.is_done();
        if let Some(event) = event {
            if let SegmentEvent::InstallAttribution(ref data) = event {
                if let Some(token) = data.campaign_token.as_ref() {
                    self.resolved_campaign_token = token.clone();
                }
            }
            self.queue_event("Install Attribution", event);
        }
        if settled {
            self.install_attribution = None;
        }
    }

    /// Adjust the periodic auto-flush interval. Restarts the timer so the new cadence takes effect
    /// immediately instead of waiting out the current cycle. Values below MIN_FLUSH_INTERVAL_SECONDS
    /// are clamped to avoid hammering the network from a misconfiguration.
    #[func]
    pub fn set_flush_interval(&mut self, seconds: f64) {
        let clamped = seconds.max(MIN_FLUSH_INTERVAL_SECONDS);
        if let Some(timer) = self.flush_timer.as_mut() {
            if (timer.get_wait_time() - clamped).abs() < f64::EPSILON {
                return;
            }
            timer.set_wait_time(clamped);
            timer.start();
        }
    }

    /// Start resolving install attribution from both Android mechanisms (issue #2670):
    /// the GA4F deferred deep link and the Play install referrer.
    /// GDScript should call this only once per install (gated by a config flag).
    #[func]
    pub fn track_install_referrer(&mut self) {
        if !matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
            return;
        }
        if self.install_attribution.is_none() {
            if let Some(marketing) = platform::marketing() {
                marketing.install_referrer();
                marketing.deferred_deep_link();
            }
            self.install_attribution = Some(InstallAttribution::start());
        }
    }

    /// Campaign token the install attribution resolved to, or "" when there was none. Only
    /// meaningful once the `Install Attribution` event has fired.
    #[func]
    pub fn get_resolved_campaign_token(&self) -> GString {
        GString::from(self.resolved_campaign_token.as_str())
    }

    /// Whether install attribution is still resolving. Callers must stop waiting on this and
    /// not on the token: an empty token reads the same whether the sources have not answered
    /// or answered with no campaign, so every campaign-less launch would stall for the
    /// full timeout.
    #[func]
    pub fn is_install_attribution_pending(&self) -> bool {
        self.install_attribution.is_some()
    }

    #[func]
    pub fn create_metrics(user_id: String, session_id: String) -> Gd<Metrics> {
        Gd::from_init_fn(|base| Self {
            queue: EventQueue::new(
                user_id,
                "EAdAcIyGP6lIQAfpFF2BXpNzpj7XNWMm".into(),
                common_fields(session_id),
            ),
            frame: Frame::new(),
            input_activity: InputActivity::default(),
            frames_until_joystick_check: 0,
            mobile_platform: None,
            device_info: None,
            debug_level: 0,
            install_attribution: None,
            resolved_campaign_token: String::new(),
            eula_accepted: false,
            firebase_init_queued: false,
            flush_timer: None,
            android_pss_mb: Arc::new(AtomicI32::new(-1)),
            base,
        })
    }

    /// The player moved or zoomed the camera with a gesture.
    pub fn note_camera_input(&mut self) {
        self.input_activity.mark(InputKind::Camera, now_ms());
    }

    fn on_window_input(&mut self, event: Gd<InputEvent>) {
        let kind = if event.is_class("InputEventKey") {
            InputKind::Keyboard
        } else if event.is_class("InputEventScreenTouch") || event.is_class("InputEventScreenDrag")
        {
            InputKind::Touch
        } else {
            return;
        };
        self.input_activity.mark(kind, now_ms());
    }

    #[func]
    pub fn update_realm(&mut self, realm: String) {
        self.queue.common.realm = realm;
    }

    #[func]
    pub fn update_identity(&mut self, dcl_eth_address: String, dcl_is_guest: bool) {
        self.queue.common.dcl_eth_address = dcl_eth_address;
        self.queue.common.dcl_is_guest = dcl_is_guest;
    }

    #[func]
    pub fn update_position(&mut self, position: String) {
        let event = SegmentEvent::ExplorerMoveToParcel(
            position.clone(),
            SegmentEventExplorerMoveToParcel {
                old_parcel: self.queue.common.position.clone(),
            },
        );
        self.queue_event("Explorer Move To Parcel", event);
        self.queue.common.position = position;
    }

    #[func]
    #[allow(clippy::too_many_arguments)]
    pub fn track_chat_message_sent(
        &mut self,
        length: u32,
        channel: String,
        is_private: bool,
        is_mention: bool,
        is_command: bool,
        community_id: String,
        screen_name: String,
    ) {
        let event = SegmentEvent::ChatMessageSent(SegmentEventChatMessageSent {
            length,
            channel,
            is_command,
            is_private,
            community_id: if community_id.is_empty() {
                None
            } else {
                Some(community_id)
            },
            is_mention,
            screen_name: if screen_name.is_empty() {
                None
            } else {
                Some(screen_name)
            },
        });
        self.queue_event("Chat Message Sent", event);
    }

    /// A push notification was tapped. Emitted from DeepLinkRouter, which is the single point
    /// every deep link passes through — cold start and warm start alike — so a push cannot be
    /// counted twice or missed depending on how the app happened to be running.
    #[func]
    pub fn track_push_opened(
        &mut self,
        push_campaign_id: String,
        push_id: String,
        start_kind: String,
    ) {
        let event = SegmentEvent::PushOpened(SegmentEventPushOpened {
            push_campaign_id,
            push_id,
            start_kind,
        });
        self.queue_event("Push Opened", event);
    }

    /// The app came to the foreground. Emitted by SessionTracker for both a cold launch and a
    /// return from background; see SegmentEventAppOpened for why the session threshold is not
    /// applied here.
    ///
    /// Overlaps Firebase's automatic `session_start` on purpose: that one lives in a different
    /// pipeline, joinable only through the `Firebase Init` pivot, and carries no notion of what
    /// brought the user in.
    #[func]
    pub fn track_app_opened(
        &mut self,
        start_kind: String,
        trigger: String,
        prev_session_id: String,
        seconds_since_last_seen: i64,
    ) {
        let event = SegmentEvent::AppOpened(SegmentEventAppOpened {
            start_kind,
            trigger,
            prev_session_id,
            seconds_since_last_seen,
        });
        self.queue_event("App Opened", event);
    }

    #[func]
    pub fn track_click_button(
        &mut self,
        button_text: String,
        screen_name: String,
        extra_properties: String,
    ) {
        let event = SegmentEvent::ClickButton(SegmentEventClickButton {
            button_text,
            screen_name,
            extra_properties: if extra_properties.is_empty() {
                None
            } else {
                Some(extra_properties)
            },
        });
        self.queue_event("Click Button", event);
    }

    /// Reports the iOS StoreKit environment to Segment. Fired once at startup
    /// (and again when the authoritative `AppTransaction` resolves) so we can
    /// validate in production that real App Store installs report `production`
    /// — before any IAP purchase flow exists. Platform-agnostic on the Rust
    /// side: callers gate to iOS. Subject to the EULA consent gate like every
    /// other event.
    #[allow(clippy::too_many_arguments)]
    #[func]
    pub fn track_ios_storekit_environment(
        &mut self,
        environment: String,
        environment_sync: String,
        source: String,
        resolve_ms: f64,
        environment_sync_at_ms: i64,
        environment_at_ms: i64,
        app_environment: String,
        can_make_payments: bool,
    ) {
        let matched = environment == environment_sync;
        let event = SegmentEvent::IosStoreKitEnvironment(SegmentEventIosStoreKitEnvironment {
            environment,
            environment_sync,
            source,
            resolve_ms,
            environment_sync_at_ms,
            environment_at_ms,
            matched,
            app_environment,
            can_make_payments,
        });
        self.queue_event("iOS StoreKit Environment", event);
    }

    /// Fired on `launchReviewFlow` invocation (issue #2739). Deliberately instruments the CALL,
    /// not the result — Play exposes no signal for whether the card was shown, rated or
    /// dismissed, so no event here may imply an outcome. `shot_id` is 1..=3 (lifetime cap) and
    /// `trigger_id` is the trigger that actually fired this shot. Called from
    /// ReviewPromptCoordinator.
    #[func]
    pub fn track_review_prompted(&mut self, shot_id: i32, trigger_id: String) {
        let event = SegmentEvent::ReviewPrompted(SegmentEventReviewPrompted {
            shot_id: shot_id.max(0) as u32,
            trigger_id,
        });
        self.queue_event("review_prompted", event);
    }

    #[func]
    pub fn track_screen_viewed(&mut self, screen_name: String, extra_properties: String) {
        let event = SegmentEvent::ScreenViewed(SegmentEventScreenViewed {
            screen_name,
            extra_properties: if extra_properties.is_empty() {
                None
            } else {
                Some(extra_properties)
            },
        });
        self.queue_event("Screen Viewed", event);
    }

    /// One hardware row per launch (#3033): SoC, GPU, CPU, RAM, brand and the verdict of the
    /// launch-time device-support checks. lobby.gd queues it as soon as that verdict is known,
    /// before any gate can end the launch, so a crash or forced update later still leaves a
    /// hardware trace joinable to this session's crash and perf rows via `session_id`.
    /// `soc_model` is the normalized chipset id the lookup used (empty off Android).
    #[func]
    pub fn track_system_info_report(&mut self, device_support: String, soc_model: String) {
        let os = Os::singleton();
        let rendering = RenderingServer::singleton();

        let mut event = SegmentEventSystemInfoReport {
            device_brand: None,
            device_model: None,
            os_version: Some(format!("{} {}", os.get_name(), os.get_version())),
            soc_manufacturer: None,
            soc_model: non_empty(soc_model),
            processor_type: non_empty(os.get_processor_name().to_string()),
            processor_count: positive(os.get_processor_count()),
            processor_max_freq_mhz: None,
            graphics_device_name: non_empty(rendering.get_video_adapter_name().to_string()),
            graphics_device_vendor: non_empty(rendering.get_video_adapter_vendor().to_string()),
            graphics_api_version: graphics_api_version(&rendering),
            system_memory_size_mb: physical_memory_mb(&os),
            device_support,
        };

        // The native host reads brand/model/RAM straight from the OS; Godot's own getters
        // return "GenericDevice" / "" / -1 there.
        if let Some(info) = &self.device_info {
            event.device_brand = non_empty(info.brand.clone());
            event.device_model = non_empty(info.model.clone());
            event.os_version = non_empty(info.os_version.clone()).or(event.os_version);
            event.soc_manufacturer = match self.mobile_platform {
                Some(MobilePlatform::Ios) => Some("Apple".to_string()),
                _ => non_empty(info.soc_manufacturer.clone()),
            };
            event.processor_type = non_empty(info.processor_type.clone()).or(event.processor_type);
            event.processor_max_freq_mhz = positive(info.processor_max_freq_mhz);
            if info.total_ram_mb >= 0 {
                event.system_memory_size_mb = Some(info.total_ram_mb as u32);
            }
        }

        self.queue_event("System Info Report", SegmentEvent::SystemInfoReport(event));
    }

    /// A scene subscribed to `localeChanged` (#2707). Emitted from Rust (scene rpc calls),
    /// once per scene instance. Adoption proxy: SDK platform module subscribes on import.
    pub fn track_scene_locale_requested(&mut self, scene_id: String, locale: String) {
        let event = SegmentEvent::SceneLocaleRequested(SegmentEventSceneLocaleRequested {
            scene_id,
            locale,
        });
        self.queue_event("Scene Locale Requested", event);
    }

    // ---------------------------------------------------------------------------
    // Loading-pipeline funnel + diagnostics (#1602 / #1640 / #2450). A SINGLE
    // "Loading Event", discriminated by `type` and correlated across one full load by
    // `loading_id`. The typed payload is built by the pure `LoadingFunnel`
    // (scene_runner/loading_funnel.rs) and emitted from `DclSceneManager` — there is no
    // JSON round-trip and no GDScript-owned schema. See SegmentEventLoading.
    // ---------------------------------------------------------------------------

    /// Queue one already-built loading funnel event. Called from Rust (DclSceneManager),
    /// not GDScript — the funnel owns the schema end-to-end.
    pub fn queue_loading_event(&mut self, event: SegmentEventLoading) {
        self.queue_event("Loading Event", SegmentEvent::Loading(Box::new(event)));
    }

    /// Called from Rust (CommunicationManager) when Pulse gives up or the outage modal shows.
    pub fn track_pulse_disconnected(&mut self, event: SegmentEventPulseDisconnected) {
        self.queue_event("Pulse Disconnected", SegmentEvent::PulseDisconnected(event));
    }

    #[func]
    pub fn track_request_friend(&mut self, receiver_id: String) {
        let event = SegmentEvent::RequestFriend(SegmentEventRequestFriend { receiver_id });
        self.queue_event("Friend Request", event);
    }

    #[func]
    pub fn track_accept_friend(&mut self, receiver_id: String, friendship_id: String) {
        let event = SegmentEvent::AcceptFriend(SegmentEventAcceptFriend {
            receiver_id,
            friendship_id: if friendship_id.is_empty() {
                None
            } else {
                Some(friendship_id)
            },
        });
        self.queue_event("Friend Accept", event);
    }

    #[func]
    pub fn track_block_user(&mut self, receiver_id: String, is_friend: bool) {
        let event = SegmentEvent::BlockUser(SegmentEventBlockUser {
            receiver_id,
            is_friend,
        });
        self.queue_event("Block User", event);
    }

    #[func]
    pub fn track_unfriend(&mut self, receiver_id: String) {
        let event = SegmentEvent::Unfriend(SegmentEventUnfriend { receiver_id });
        self.queue_event("Unfriend", event);
    }

    /// Per-attempt event from AttestationService's FSM. See
    /// data_definition::SegmentEventAttestationAttempt for field meanings.
    ///
    /// GDScript-friendly signature: nullable fields use sentinels because
    /// gdext doesn't surface Option<T> well across the FFI boundary.
    ///   - String fields: empty string ("") == None.
    ///   - Numeric fields: -1 == None.
    #[func]
    #[allow(clippy::too_many_arguments)]
    pub fn track_attestation_attempt(
        &mut self,
        platform: String,
        cycle_id: String,
        attempt_number: u32,
        trigger: String,
        bff_url: String,
        outcome: String,
        failure_step: String,
        failure_code: String,
        attempt_duration_ms: u32,
        // Packed timings + session ttl to stay under gdext's ParamTuple
        // arity limit. Layout (index → field, -1 = None):
        //   [0] challenge_ms       (iOS step 1)
        //   [1] generate_key_ms    (iOS step 2)
        //   [2] attest_key_ms      (iOS step 3)
        //   [3] play_integrity_ms  (Android step 1)
        //   [4] post_session_ms    (both, step final)
        //   [5] session_ttl_s      (success only)
        extras: godot::builtin::PackedInt32Array,
    ) {
        let opt_str = |s: String| if s.is_empty() { None } else { Some(s) };
        let at = |i: usize| -> i32 { extras.get(i).unwrap_or(-1) };
        let opt_u32 = |i: usize| -> Option<u32> {
            let n = at(i);
            if n < 0 {
                None
            } else {
                Some(n as u32)
            }
        };
        let opt_i64 = |i: usize| -> Option<i64> {
            let n = at(i);
            if n < 0 {
                None
            } else {
                Some(n as i64)
            }
        };
        let event = SegmentEvent::AttestationAttempt(SegmentEventAttestationAttempt {
            platform,
            cycle_id,
            attempt_number,
            trigger,
            bff_url,
            outcome,
            failure_step: opt_str(failure_step),
            failure_code: opt_str(failure_code),
            attempt_duration_ms,
            challenge_ms: opt_u32(0),
            generate_key_ms: opt_u32(1),
            attest_key_ms: opt_u32(2),
            play_integrity_ms: opt_u32(3),
            post_session_ms: opt_u32(4),
            session_ttl_s: opt_i64(5),
        });
        self.queue_event("Attestation Attempt", event);
    }

    /// One per silent thirdweb guest-login attempt. See
    /// data_definition::SegmentEventGuestWalletCreation for field meanings.
    ///
    /// GDScript-friendly sentinels (gdext doesn't surface Option<T> across FFI):
    ///   - `failure_reason`: empty string ("") == None (success path).
    ///   - `http_status`: -1 == None.
    ///   - `duration_ms`: clamped to >= 0.
    #[func]
    pub fn track_guest_wallet_creation(
        &mut self,
        outcome: String,
        is_new_user: bool,
        failure_reason: String,
        http_status: i64,
        duration_ms: i64,
    ) {
        let event = SegmentEvent::GuestWalletCreation(SegmentEventGuestWalletCreation {
            outcome,
            is_new_user,
            failure_reason: if failure_reason.is_empty() {
                None
            } else {
                Some(failure_reason)
            },
            http_status: if http_status < 0 {
                None
            } else {
                Some(http_status as u32)
            },
            duration_ms: duration_ms.max(0) as u32,
        });
        self.queue_event("Guest Wallet Creation", event);
    }

    /// One watched request outcome. See data_definition::SegmentEventRequestResult.
    ///
    /// GDScript-friendly sentinels: `status` -1 == None, empty string == None.
    #[func]
    #[allow(clippy::too_many_arguments)]
    pub fn track_request_result(
        &mut self,
        context: String,
        endpoint: String,
        method: String,
        ok: bool,
        status: i64,
        error: String,
        duration_ms: i64,
        extra_properties: String,
    ) {
        let opt_str = |s: String| if s.is_empty() { None } else { Some(s) };
        let event = SegmentEvent::RequestResult(SegmentEventRequestResult {
            context,
            endpoint,
            method,
            ok,
            status: if status < 0 {
                None
            } else {
                Some(status as u32)
            },
            error: opt_str(error),
            duration_ms: duration_ms.max(0) as u32,
            extra_properties: opt_str(extra_properties),
        });
        self.queue_event("Request Result", event);
    }

    /// Boot-time cache probe event. `remaining_s` is -1 (becomes None) for any
    /// miss outcome.
    #[func]
    pub fn track_attestation_session_cache_loaded(
        &mut self,
        platform: String,
        result: String,
        remaining_s: i64,
    ) {
        let event = SegmentEvent::AttestationSessionCacheLoaded(
            SegmentEventAttestationSessionCacheLoaded {
                platform,
                result,
                remaining_s: if remaining_s < 0 {
                    None
                } else {
                    Some(remaining_s)
                },
            },
        );
        self.queue_event("Attestation Session Cache Loaded", event);
    }

    #[func]
    pub fn flush(&mut self) {
        // Consent gate: refuse to flush before the user has accepted the EULA. Events stay
        // queued until consent is granted, then the next flush/tick ships them.
        if !self.eula_accepted {
            tracing::debug!("flush() ignored: EULA not yet accepted");
            return;
        }

        tracing::debug!("Flushing metrics - forcing immediate send of all pending events");

        // Process all events with ignore_batch_limit = true
        self.send_events(true);
    }

    /// Open the consent gate. Flipping it on auto-flushes any pre-consent events that were queued
    /// (ACCEPT_EULA screen/click, START, etc.) so callers don't need to remember an explicit flush.
    #[func]
    pub fn set_eula_accepted(&mut self, accepted: bool) {
        if self.eula_accepted == accepted {
            return;
        }
        self.eula_accepted = accepted;
        tracing::info!("Metrics EULA gate set to {}", accepted);
        if accepted {
            self.flush();
        }
    }

    #[func]
    pub fn get_eula_accepted(&self) -> bool {
        self.eula_accepted
    }

    /// Fire an `eula_accepted` event through Firebase Analytics (Android only). Intended to be
    /// called from GDScript right after `set_eula_accepted(true)` so this event itself respects
    /// the consent gate (we never log it before the user has actually accepted).
    #[func]
    pub fn track_eula_accepted(&mut self) {
        if !self.eula_accepted {
            return;
        }
        if !matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
            return;
        }
        if self.debug_level > 0 {
            tracing::debug!("[Metrics] Firebase event 'eula_accepted'");
        }
        if let Some(marketing) = platform::marketing() {
            marketing.log_event("eula_accepted", "");
        }
    }

    /// Fire a `login` event through Firebase Analytics (Android only).
    /// `dcl_eth_address` and `is_guest` are passed directly from the `wallet_connected` signal
    /// because `common.dcl_eth_address` is only updated later via `update_identity`.
    #[func]
    pub fn track_login(&mut self, dcl_eth_address: String, is_guest: bool) {
        if !self.eula_accepted {
            return;
        }
        if !matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
            return;
        }
        let params = serde_json::json!({
            "is_guest": is_guest,
            "dcl_eth_address": dcl_eth_address,
        });
        let params_str = params.to_string();
        if self.debug_level > 0 {
            tracing::debug!("[Metrics] Firebase event 'login_success': {}", params_str);
        }
        if let Some(marketing) = platform::marketing() {
            marketing.log_event("login_success", &params_str);
        }
    }

    /// Fire a one-shot `first_move_in_world` event through Firebase Analytics (Android only).
    /// Intended to be called from GDScript the first time the player actually moves after a
    /// `loading_finished`. Returns true when the event was actually dispatched — callers should
    /// persist the `first_move_in_world_sent` config flag ONLY on `true` so we don't burn the
    /// one-shot on platforms where the event was a no-op (non-Android, pre-EULA).
    #[func]
    pub fn track_first_move_in_world(&mut self) -> bool {
        if !self.eula_accepted {
            return false;
        }
        if !matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
            return false;
        }
        let params = serde_json::json!({
            "position": self.queue.common.position,
            "realm": self.queue.common.realm,
            "is_guest": self.queue.common.dcl_is_guest,
        });
        let params_str = params.to_string();
        if self.debug_level > 0 {
            tracing::debug!(
                "[Metrics] Firebase event 'first_move_in_world': {}",
                params_str
            );
        }
        platform::marketing().is_some_and(|m| m.log_event("first_move_in_world", &params_str))
    }

    /// Fire the `first_social_action` Firebase event (Android only). `action` is one of `emote`,
    /// `chat`, `friend_request`, `friend_accept`. Once per install is the caller's job: persist
    /// its flag ONLY on `true`, same contract as `track_first_move_in_world`. `is_guest` comes
    /// from the caller because `common.dcl_is_guest` is false for thirdweb (Play-as-Guest) guests.
    #[func]
    pub fn track_first_social_action(&mut self, action: String, is_guest: bool) -> bool {
        if !self.eula_accepted {
            return false;
        }
        if !matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
            return false;
        }
        let params = serde_json::json!({
            "action": action,
            "is_guest": is_guest,
            "dcl_eth_address": self.queue.common.dcl_eth_address,
        });
        let params_str = params.to_string();
        if self.debug_level > 0 {
            tracing::debug!(
                "[Metrics] Firebase event 'first_social_action': {}",
                params_str
            );
        }
        platform::marketing().is_some_and(|m| m.log_event("first_social_action", &params_str))
    }

    #[func]
    pub fn set_debug_level(&mut self, level: u8) {
        self.debug_level = level.min(1); // Clamp to 0-1

        if self.debug_level == 1 {
            tracing::info!("Metrics debug mode enabled");
        } else {
            tracing::info!("Metrics debug mode disabled");
        }
    }

    #[func]
    pub fn get_debug_level(&self) -> u8 {
        self.debug_level
    }

    fn send_events(&mut self, ignore_batch_limit: bool) {
        let http_requester = DclGlobal::singleton()
            .bind_mut()
            .get_http_requester()
            .bind_mut()
            .get_http_queue_requester();
        self.queue
            .process_and_send_events(http_requester, ignore_batch_limit);
    }
}

impl Metrics {
    /// Stamp an event with its creation time and a stable message id, print it in debug mode, and
    /// queue it for the next flush. Every event path goes through here so the per-event
    /// `timestamp`/`messageId` are captured at creation — NOT at flush, which is what preserves
    /// chronology and makes retries deduplicable.
    fn queue_event(&mut self, event_name: &str, event: SegmentEvent) {
        let debug_copy = (self.debug_level > 0).then(|| event.clone());
        let (created_at, message_id) = self.queue.queue_event(event);
        if let Some(event) = debug_copy {
            self.debug_print_event(event_name, &event, created_at, &message_id);
        }
    }

    /// Print the full event as it will be sent, using the creation metadata it was stamped with.
    fn debug_print_event(
        &self,
        event_name: &str,
        event: &SegmentEvent,
        created_at: DateTime<Utc>,
        message_id: &str,
    ) {
        let json = self.queue.batch_item_json(event, created_at, message_id);
        tracing::debug!("[Metrics] Event queued: {}\n{}", event_name, json);
    }

    fn populate_event_metrics(&self, event: &mut SegmentEvent) {
        if let SegmentEvent::PerformanceMetrics(metrics) = event {
            // Fetch dynamic mobile metrics ONLY when event is about to be sent
            let mobile_metrics = platform::device().map(|device| {
                let mut readings = device.readings();
                if matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
                    // PSS sampled by the previous refresh (one event old).
                    readings.memory_usage_mb = self.android_pss_mb.load(Ordering::Relaxed);
                    refresh_pss_in_background(self.android_pss_mb.clone());
                }
                readings
            });

            // Populate mobile metrics
            if let Some(mobile_metrics) = mobile_metrics {
                metrics.memory_usage = mobile_metrics.memory_usage_mb;
                metrics.device_temperature_celsius = Some(mobile_metrics.temperature_celsius);
                metrics.device_thermal_state = if mobile_metrics.thermal_state.is_empty() {
                    None
                } else {
                    Some(mobile_metrics.thermal_state)
                };
                metrics.battery_percent = if mobile_metrics.battery_percent >= 0.0 {
                    Some(mobile_metrics.battery_percent)
                } else {
                    None
                };
                metrics.charging_state = if mobile_metrics.charging_state.is_empty()
                    || mobile_metrics.charging_state == "unknown"
                {
                    None
                } else {
                    Some(mobile_metrics.charging_state)
                };
            }

            // Populate static device info
            if let Some(device_info) = &self.device_info {
                metrics.device_brand = if device_info.brand.is_empty() {
                    None
                } else {
                    Some(device_info.brand.clone())
                };
                metrics.device_model = if device_info.model.is_empty() {
                    None
                } else {
                    Some(device_info.model.clone())
                };
                metrics.os_version = if device_info.os_version.is_empty() {
                    None
                } else {
                    Some(device_info.os_version.clone())
                };
                metrics.total_ram_mb = if device_info.total_ram_mb >= 0 {
                    Some(device_info.total_ram_mb as u32)
                } else {
                    None
                };
            }

            // Populate network and player count from DclGlobal
            if let Some(global) = DclGlobal::try_singleton() {
                let global_bind = global.bind();

                // Network metrics
                let content_provider = global_bind.content_provider.clone();
                let content_provider_bind = content_provider.bind();

                let peak_speed = content_provider_bind.get_network_speed_peak_mbs();
                metrics.network_speed_peak_mbps = Some(peak_speed as f32);

                let used_last_minute = content_provider_bind.get_network_used_last_minute_mb();
                metrics.network_used_last_minute_mb = Some(used_last_minute as f32);

                // Player count
                metrics.player_count = global_bind.avatars.bind().get_avatars_count();

                // JavaScript (V8) heap memory metrics (requires use_deno feature)
                #[cfg(feature = "use_deno")]
                {
                    let scene_runner = global_bind.scene_runner.clone();
                    let scene_runner_bind = scene_runner.bind();

                    let jsheap_total_mb = scene_runner_bind.get_total_deno_memory_mb();
                    let jsheap_count = scene_runner_bind.get_deno_scene_count();
                    let jsheap_avg_mb = scene_runner_bind.get_average_deno_memory_mb();

                    if jsheap_count > 0 {
                        // Populate existing field in megabytes
                        metrics.used_jsheap_size = jsheap_total_mb as i32;
                        // Populate additional context fields
                        metrics.js_scene_count = Some(jsheap_count);
                        metrics.average_jsheap_mb = Some(jsheap_avg_mb as f32);
                    }
                }

                // Dynamic graphics metrics
                let dynamic_manager = global_bind.dynamic_graphics_manager.clone();
                let dm_bind = dynamic_manager.bind();
                metrics.dynamic_graphics_enabled = Some(dm_bind.is_enabled());
                if dm_bind.is_enabled() {
                    metrics.dynamic_graphics_state = Some(dm_bind.get_state_name().to_string());
                    metrics.dynamic_graphics_profile = Some(dm_bind.get_current_profile());
                    metrics.frame_time_ratio = Some(dm_bind.get_frame_time_ratio() as f32);
                    // Use the internal thermal state from the dynamic manager
                    metrics.dynamic_graphics_thermal_state =
                        Some(dm_bind.get_thermal_state_string().to_string());
                }

                // Hardware benchmark result from config (GDScript property)
                if let Some(score) = crate::engine::benchmark_gpu_score() {
                    if score > 0.0 {
                        metrics.benchmark_gpu_score = Some(score as f32);
                    }
                }

                // Optimized asset counters
                let opt_scenes = content_provider_bind.get_optimized_scene_count();
                let rt_scenes = content_provider_bind.get_runtime_scene_count();
                let opt_wearables = content_provider_bind.get_optimized_wearable_count();
                let rt_wearables = content_provider_bind.get_runtime_wearable_count();

                metrics.optimized_scene_count = Some(opt_scenes as u64);
                metrics.runtime_scene_count = Some(rt_scenes as u64);
                metrics.optimized_wearable_count = Some(opt_wearables as u64);
                metrics.runtime_wearable_count = Some(rt_wearables as u64);

                let total_scenes = opt_scenes + rt_scenes;
                metrics.optimized_scene_pct = if total_scenes > 0 {
                    Some((opt_scenes as f32 / total_scenes as f32) * 100.0)
                } else {
                    None
                };

                let total_wearables = opt_wearables + rt_wearables;
                metrics.optimized_wearable_pct = if total_wearables > 0 {
                    Some((opt_wearables as f32 / total_wearables as f32) * 100.0)
                } else {
                    None
                };
            }
        }
    }
}

/// Godot's own reading of the device UTC offset, in minutes (`local = utc + offset`).
///
/// Not `Time.get_time_zone_from_system()["bias"]`: its minute arithmetic truncates toward zero,
/// so it reports -90 for Newfoundland (-150) and -510 for the Marquesas (-570).
fn device_utc_offset_minutes() -> i32 {
    let time = Time::singleton();
    // Read the local wall clock as if it were UTC — the gap to real UTC is the offset.
    let local_as_utc =
        time.get_unix_time_from_datetime_dict(&time.get_datetime_dict_from_system()) as f64;
    ((local_as_utc - time.get_unix_time_from_system()) / 60.0).round() as i32
}

fn common_fields(session_id: String) -> SegmentEventCommonExplorerFields {
    SegmentEventCommonExplorerFields::new(
        session_id,
        &Os::singleton().get_name().to_string(),
        env!("GODOT_EXPLORER_VERSION"),
        device_utc_offset_minutes(),
    )
}

/// A source's JSON status object as the core's attribution tracker reads it.
fn reading_of(json: &str) -> Option<Reading> {
    serde_json::from_str(json).ok()
}

fn refresh_pss_in_background(target: Arc<AtomicI32>) {
    static IN_FLIGHT: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if IN_FLIGHT.swap(true, Ordering::AcqRel) {
        return;
    }
    let spawned = std::thread::Builder::new()
        .name("metrics-pss".into())
        .spawn(move || {
            if let Some(mb) = read_self_pss_mb() {
                target.store(mb, Ordering::Relaxed);
            }
            IN_FLIGHT.store(false, Ordering::Release);
        });
    if spawned.is_err() {
        IN_FLIGHT.store(false, Ordering::Release);
    }
}

/// The host's device readings with the process memory filled in where the host leaves it to the
/// engine (Android PSS): a slow read, not for the game loop. `None` without a host.
#[cfg(feature = "use_memory_debugger")]
pub(crate) fn device_readings_with_memory() -> Option<platform::DeviceReadings> {
    let mut readings = platform::device()?.readings();
    if readings.memory_usage_mb < 0 {
        readings.memory_usage_mb = read_self_pss_mb().unwrap_or(-1);
    }
    Some(readings)
}

/// Total PSS of this process in MB, the same figure `Debug.getMemoryInfo` sums.
fn read_self_pss_mb() -> Option<i32> {
    let rollup = std::fs::read_to_string("/proc/self/smaps_rollup").ok()?;
    let kb: i64 = rollup
        .lines()
        .find_map(|l| l.strip_prefix("Pss:"))?
        .trim()
        .trim_end_matches("kB")
        .trim()
        .parse()
        .ok()?;
    Some((kb / 1024) as i32)
}

fn non_empty(value: String) -> Option<String> {
    if value.is_empty() {
        None
    } else {
        Some(value)
    }
}

fn positive(value: i32) -> Option<u32> {
    (value > 0).then_some(value as u32)
}

/// `OS.get_memory_info()["physical"]` is bytes, or -1 when the platform can't tell.
fn physical_memory_mb(os: &Gd<Os>) -> Option<u32> {
    let bytes = os
        .get_memory_info()
        .get("physical")
        .and_then(|v| v.try_to::<i64>().ok())
        .unwrap_or(-1);
    (bytes > 0).then_some((bytes / (1024 * 1024)) as u32)
}

/// Godot reports only the version number for Vulkan ("1.1.128"), Metal ("3.1") and D3D12, so
/// the API name is prefixed; OpenGL's string already names it ("OpenGL ES 3.2 V@0502.0 ...").
fn graphics_api_version(rendering: &Gd<RenderingServer>) -> Option<String> {
    let version = non_empty(rendering.get_video_adapter_api_version().to_string())?;
    let api = match rendering
        .get_current_rendering_driver_name()
        .to_string()
        .as_str()
    {
        "vulkan" => "Vulkan",
        "metal" => "Metal",
        "d3d12" => "Direct3D 12",
        _ => return Some(version),
    };
    Some(format!("{api} {version}"))
}

// itests live in a non-cfg(test) module so they compile into the extension and register with the
// Godot test runner.
mod itest {
    use godot::classes::{InputEventKey, InputEventMouseMotion, InputEventScreenTouch};
    use godot::global::Key;

    use super::*;

    /// The kinds the next report carries: touch, joystick, keyboard, camera.
    fn reported(metrics: &mut Gd<Metrics>) -> [bool; 4] {
        let mut metrics = metrics.bind_mut();
        let Some(SegmentEvent::PerformanceMetrics(mut report)) =
            (0..1000).find_map(|_| Frame::process(&mut metrics.frame, 16.0))
        else {
            panic!("1000 frames make a performance report");
        };
        metrics.input_activity.report(now_ms(), &mut report);
        [
            report.input_touch,
            report.input_joystick,
            report.input_keyboard,
            report.input_camera,
        ]
    }

    fn send(event: Gd<InputEvent>) {
        let mut input = Input::singleton();
        input.parse_input_event(&event);
        input.flush_buffered_events();
    }

    #[godot::test::itest]
    fn the_report_carries_the_input_the_window_received(ctx: &crate::framework::TestContext) {
        let mut metrics = Metrics::create_metrics(String::new(), String::new());
        ctx.scene_tree.clone().add_child(&metrics);

        send(InputEventMouseMotion::new_gd().upcast());
        assert_eq!(reported(&mut metrics), [false; 4]);

        let mut touch = InputEventScreenTouch::new_gd();
        touch.set_pressed(true);
        send(touch.upcast());
        assert_eq!(reported(&mut metrics), [true, false, false, false]);

        let mut key = InputEventKey::new_gd();
        key.set_keycode(Key::F9);
        key.set_pressed(true);
        send(key.upcast());
        assert_eq!(reported(&mut metrics), [false, false, true, false]);

        Input::singleton().action_press("ia_forward");
        for _ in 0..JOYSTICK_CHECK_INTERVAL_FRAMES {
            metrics.bind_mut().process(0.016);
        }
        Input::singleton().action_release("ia_forward");
        assert_eq!(reported(&mut metrics), [false, true, false, false]);

        metrics.bind_mut().note_camera_input();
        assert_eq!(reported(&mut metrics), [false, false, false, true]);
        assert_eq!(reported(&mut metrics), [false; 4]);

        metrics.queue_free();
    }
}
