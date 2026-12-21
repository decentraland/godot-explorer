use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicI32, Ordering},
        Arc, Mutex,
    },
};

use chrono::{DateTime, SecondsFormat, Utc};
use godot::{
    classes::{Os, RenderingServer, Timer},
    prelude::*,
};
use uuid::Uuid;

use crate::{
    godot_classes::{
        dcl_android_plugin::DclAndroidPlugin,
        dcl_global::DclGlobal,
        dcl_ios_plugin::{DclIosPlugin, DclMobileDeviceInfo},
    },
    http_request::{
        http_queue_requester::HttpQueueRequester,
        request_response::{RequestOption, ResponseType},
    },
    scene_runner::tokio_runtime::TokioRuntime,
};

use super::{
    attribution::{Attribution, ConversionStep},
    d1_retention::{self, D1State, D1Step, PendingD1Retained},
    data_definition::{
        build_segment_device_identify_body, build_segment_event_batch_item,
        build_segment_identify_body, device_utc_offset_minutes, PushIdentifyTraits, PushPlatform,
        SegmentEvent, SegmentEventAcceptFriend, SegmentEventAppOpened, SegmentEventAttPrompt,
        SegmentEventAttestationAttempt, SegmentEventAttestationSessionCacheLoaded,
        SegmentEventBlockUser, SegmentEventChatMessageSent, SegmentEventClickButton,
        SegmentEventCommonExplorerFields, SegmentEventExplorerMoveToParcel,
        SegmentEventFirebaseInit, SegmentEventGuestWalletCreation,
        SegmentEventIosStoreKitEnvironment, SegmentEventLoading, SegmentEventLoginStreakClaim,
        SegmentEventLoginStreakDayCounted, SegmentEventPulseDisconnected, SegmentEventPushOpened,
        SegmentEventRequestFriend, SegmentEventRequestResult, SegmentEventReviewPrompted,
        SegmentEventSceneLocaleRequested, SegmentEventScreenViewed, SegmentEventSystemInfoReport,
        SegmentEventUnfriend,
    },
    device_identifiers::DeviceIdentifierReader,
    frame::Frame,
    install_attribution::InstallAttribution,
};

#[derive(Clone, Copy)]
enum MobilePlatform {
    Ios,
    Android,
}

/// A Segment event together with the metadata captured the moment it was queued. Holding the
/// creation time (and a stable message id) here — rather than stamping it at flush — is what
/// keeps per-event chronology: a batch no longer collapses to a single flush instant.
struct QueuedSegmentEvent {
    event: SegmentEvent,
    // Wall-clock time when the event was queued on the device.
    created_at: DateTime<Utc>,
    // Stable per-event id (UUID v4). Kept identical across retries so Segment can deduplicate.
    message_id: String,
}

#[derive(GodotClass)]
#[class(base=Node)]
pub struct Metrics {
    // Frame metrics
    frame: Frame,

    // Config
    user_id: String,
    write_key: String,

    // Common data to serialize
    common: SegmentEventCommonExplorerFields,

    // Collect events to send
    events: Vec<QueuedSegmentEvent>,
    serialized_events: Vec<String>,

    // Events from a batch whose HTTP send failed. Drained back into `serialized_events` on the
    // next flush so transient network failures (common on mobile) don't silently drop data. The
    // JSON here already carries the original `timestamp`/`messageId`, so re-sends keep the true
    // event time and Segment deduplicates them. Shared with the detached send task via Arc/Mutex.
    retry_buffer: Arc<Mutex<Vec<String>>>,

    // Which mobile platform is available (checked once at ready)
    mobile_platform: Option<MobilePlatform>,
    // Static mobile device info (fetched once at ready)
    device_info: Option<DclMobileDeviceInfo>,

    // Debug level: 0=disabled, 1=enabled (full JSON output)
    debug_level: u8,

    // Install attribution tracker (Android only, None when not applicable or already sent)
    install_attribution: Option<InstallAttribution>,
    // Campaign token the attribution resolved to, read by GDScript after the event fires
    resolved_campaign_token: String,
    // Tenjin: funnel events out, install attribution in
    attribution: Attribution,
    // Set once the iOS ATT prompt resolved or was not needed; Tenjin waits for it (#3183).
    tracking_authorization_settled: bool,
    // IDFV / IDFA / GAID / App Set ID / Tenjin id, attached to a few events at send (#3272).
    device_ids: DeviceIdentifierReader,

    // Consent gate. While the user has not accepted the EULA, events are queued in `self.events`
    // but never serialized or shipped (neither to Segment nor to Firebase).
    eula_accepted: bool,

    // Set to true after the first `Firebase Init` Segment event is queued (via the plugin signal).
    // Guards against duplicate emissions if the plugin ever re-fires the signal.
    firebase_init_queued: bool,

    // Reference to the periodic flush timer, kept so GDScript can adjust the interval at runtime
    // (e.g. shorter cadence outside Discover so events ship faster, longer inside Discover where
    // many events batch nicely).
    flush_timer: Option<Gd<Timer>>,

    // --- Push ---
    // Guards against re-sending an identical identify: (token, permission) as last shipped.
    // The permission belongs in the key because it changes *after* the first identify goes
    // out — the prompt fires over the lobby's Let's Go screen, well past startup — and a guard
    // keyed on the token alone would leave every freshly-granted user recorded as `denied` until
    // their next launch, i.e. excluded from the first audience they qualify for.
    push_identify_sent: Option<(String, String)>,
    // Remote kill switch (feature flag `push-enabled`), set from GDScript once flags resolve.
    // Defaults to true: failing open matters more than the flag, because the real emergency
    // stop is server-side (stop sending) and this only throttles collecting new tokens.
    push_enabled: bool,
    // Whether `push-enabled` has been read yet. The cached push token is available in `ready()`
    // on every launch after install, so without this the startup identify always won the race
    // and the flag could only ever suppress rotations — i.e. it was not a kill switch at all.
    push_flag_resolved: bool,
    // An identify waiting for the flag. FeatureFlags always resolves, within 5s even offline
    // (it fails open), so this is a short hold and never an indefinite one.
    push_identify_pending: Option<String>,

    // Android PSS in MB (-1 = unknown), refreshed off the engine thread: getMobileMetrics walks
    // /proc/self/smaps on the calling thread (~100 ms on an A54).
    android_pss_mb: Arc<AtomicI32>,

    // Message id of a queued `d1_retained_client`. The send task clears it once Segment answers 2xx
    // for a batch holding it; the flush tick then tells GDScript to mark it sent.
    d1_retained_in_flight: Arc<Mutex<Option<String>>>,
    d1_retained_awaiting_ack: bool,

    base: Base<Node>,
}

const SEGMENT_EVENT_SIZE_LIMIT_BYTES: usize = 32000;
const SEGMENT_BATCH_SIZE_LIMIT_BYTES: usize = 500000;

// Upper bound on how many failed-send events we hold for retry. Bounds memory during a long
// outage; once exceeded we drop the oldest (they're the most likely to be stale) and log it.
const MAX_RETRY_BUFFER_EVENTS: usize = 1000;

// Default flush cadence used outside the lobby. The lobby overrides this to a snappier 2s via
// set_flush_interval so onboarding/auth events ship fast; the rest of the app batches at 10s.
const DEFAULT_FLUSH_INTERVAL_SECONDS: f64 = 10.0;
const MIN_FLUSH_INTERVAL_SECONDS: f64 = 0.5;

#[godot_api]
impl INode for Metrics {
    fn init(base: Base<Node>) -> Self {
        Self {
            user_id: "".into(),
            common: SegmentEventCommonExplorerFields::new("".into()),
            write_key: "".into(),
            frame: Frame::new(),
            events: Vec::new(),
            serialized_events: Vec::new(),
            retry_buffer: Arc::new(Mutex::new(Vec::new())),
            mobile_platform: None,
            device_info: None,
            debug_level: 0,
            install_attribution: None,
            attribution: Attribution::default(),
            tracking_authorization_settled: false,
            device_ids: DeviceIdentifierReader::default(),
            resolved_campaign_token: String::new(),
            eula_accepted: false,
            firebase_init_queued: false,
            flush_timer: None,
            push_identify_sent: None,
            push_enabled: true,
            push_flag_resolved: false,
            push_identify_pending: None,
            android_pss_mb: Arc::new(AtomicI32::new(-1)),
            d1_retained_in_flight: Arc::new(Mutex::new(None)),
            d1_retained_awaiting_ack: false,
            base,
        }
    }

    fn ready(&mut self) {
        let mut timer = Timer::new_alloc();
        timer.set_wait_time(DEFAULT_FLUSH_INTERVAL_SECONDS);
        timer.set_one_shot(false);
        timer.set_autostart(true);

        let callable = self.base().callable("timer_timeout");
        timer.connect("timeout", &callable);

        self.base_mut().add_child(&timer.clone().upcast::<Node>());
        self.flush_timer = Some(timer);

        // Check which mobile plugin is available and fetch static device info (checked once)
        if DclIosPlugin::is_available() {
            self.mobile_platform = Some(MobilePlatform::Ios);
            self.device_info = DclIosPlugin::get_mobile_device_info_internal();
            tracing::debug!("iOS mobile platform detected for metrics collection");
        } else if DclAndroidPlugin::is_available() {
            self.mobile_platform = Some(MobilePlatform::Android);
            self.device_info = DclAndroidPlugin::get_mobile_device_info_internal();
            refresh_pss_in_background(self.android_pss_mb.clone());
            tracing::debug!("Android mobile platform detected for metrics collection");
        }

        // Connect to the plugin's one-shot signal that fires when Firebase resolves the app
        // instance id. The signal handler is what queues the Segment-side `Firebase Init`
        // linking event — we don't gate anything else on it.
        //
        // Race: the plugin's init runs in `onGodotSetupCompleted`, which happens BEFORE this
        // `ready()` on the Metrics node. If Firebase's `getAppInstanceId` resolved synchronously
        // (cache hit) the signal may have already fired before our `connect` above. We close that
        // by reading the cached value back and delivering it manually — the `firebase_init_queued`
        // guard inside `_on_firebase_app_instance_id_ready` makes this idempotent.
        //
        // Also seed the Firebase user id and a `session_id` user property so every subsequent
        // Firebase event (including SDK auto-events like session_start / screen_view) carries
        // both — that's the Firebase → Segment pivot, no separate anchor event needed.
        if matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
            let callable = self.base().callable("_on_firebase_app_instance_id_ready");
            DclAndroidPlugin::connect_firebase_app_instance_id_ready(&callable);

            let cached = DclAndroidPlugin::get_firebase_app_instance_id();
            if !cached.to_string().is_empty() {
                self._on_firebase_app_instance_id_ready(cached);
            }

            DclAndroidPlugin::set_firebase_user_id(GString::from(&self.user_id));
            DclAndroidPlugin::set_firebase_user_property(
                GString::from("session_id"),
                GString::from(&self.common.session_id),
            );

            // Push registration. Same race as above — the plugin asks FCM for the token in
            // `onGodotSetupCompleted`, before this `ready()` — so read the cached value back
            // after connecting. `push_identify_sent_token` makes the double delivery a no-op.
            let ready_cb = self.base().callable("_on_fcm_token_ready");
            DclAndroidPlugin::connect_fcm_token_ready(&ready_cb);
            let refreshed_cb = self.base().callable("_on_fcm_token_refreshed");
            DclAndroidPlugin::connect_fcm_token_refreshed(&refreshed_cb);

            let cached_token = DclAndroidPlugin::get_fcm_token();
            if !cached_token.to_string().is_empty() {
                self._on_fcm_token_ready(cached_token);
            }
        }

        // Same race on iOS: push_service.mm asks UIKit for the token from the plugin's module
        // init, well before this `ready()`, so read the cached value back after connecting.
        if matches!(self.mobile_platform, Some(MobilePlatform::Ios)) {
            let ready_cb = self.base().callable("_on_apns_token_ready");
            DclIosPlugin::connect_apns_token_ready(&ready_cb);

            let cached_token = DclIosPlugin::get_apns_token();
            if !cached_token.to_string().is_empty() {
                self._on_apns_token_ready(cached_token);
            }
        }

        self.device_ids.start();
        self.queue_device_identify_if_changed();
    }

    fn process(&mut self, delta: f64) {
        // frame.process() returns Some only when 1000 frames have been collected
        if let Some(mut frame_data) = self.frame.process(1000.0 * delta as f32) {
            // Enrich the event with mobile/device/network data
            self.populate_event_metrics(&mut frame_data);
            self.queue_event("Performance Metrics", frame_data);
        }
    }
}

#[godot_api]
impl Metrics {
    /// Plugin signal handler — fires once when Firebase resolves the app instance id. Queues the
    /// Segment `Firebase Init` linking event with the resolved id. Idempotent: subsequent
    /// emissions are ignored.
    ///
    /// If the id arrives empty (SDK failed the async fetch, or Firebase wasn't on the classpath
    /// but the signal fired anyway) we log loudly and skip queueing — an event with no
    /// `firebase_user_id` provides no cross-system pivot value and would just pollute Segment.
    #[func]
    fn _on_firebase_app_instance_id_ready(&mut self, id: GString) {
        if self.firebase_init_queued {
            return;
        }
        self.firebase_init_queued = true;
        let id_str = id.to_string();
        if id_str.is_empty() {
            tracing::error!(
                "Firebase app instance id resolved empty — skipping `Firebase Init` Segment event \
                 (no Segment↔Firebase pivot will be available for this session)"
            );
            return;
        }
        let event = SegmentEvent::FirebaseInit(SegmentEventFirebaseInit {
            firebase_user_id: id_str,
        });
        self.queue_event("Firebase Init", event);
    }

    /// Plugin signal handler — the FCM registration token resolved for this launch.
    ///
    /// Fires exactly once per launch, with an empty token when the device cannot receive push
    /// (no Play Services, no google-services.json). The empty case is still worth an identify:
    /// it is how a device that *cannot* be reached is told apart from one that simply has not
    /// reported yet.
    #[func]
    fn _on_fcm_token_ready(&mut self, token: GString) {
        self.emit_push_identify(token.to_string());
    }

    /// Plugin signal handler — FCM rotated the token mid-session, invalidating whatever is
    /// mapped server-side. Re-sent immediately rather than at the next launch, which could be
    /// days away and would push to a dead token in the meantime.
    #[func]
    fn _on_fcm_token_refreshed(&mut self, token: GString) {
        tracing::info!("[Push] FCM token rotated, re-sending identify");
        self.emit_push_identify(token.to_string());
    }

    /// Plugin signal handler — the APNs device token resolved for this launch. Once per
    /// launch, "" when registration failed (simulator, offline). APNs re-issues the token on
    /// every launch, so there is no separate rotation path to listen to.
    #[func]
    fn _on_apns_token_ready(&mut self, token: GString) {
        self.emit_push_identify(token.to_string());
    }

    /// Remote kill switch for push registration (feature flag `push-enabled`), called from
    /// GDScript once flags resolve. Turning it off stops new tokens from being mapped; it does
    /// NOT stop delivery to tokens already collected — that is a server-side decision.
    #[func]
    pub fn set_push_enabled(&mut self, enabled: bool) {
        let first_read = !self.push_flag_resolved;
        self.push_flag_resolved = true;
        if self.push_enabled != enabled {
            self.push_enabled = enabled;
            tracing::info!("[Push] registration flag set to {}", enabled);
        }
        // Release whatever was held for this answer. Deliberately not behind the equality check
        // above: the flag resolving to its default value is the common case, and it still has to
        // let the waiting identify through.
        if first_read {
            if let Some(token) = self.push_identify_pending.take() {
                self.emit_push_identify(token);
            }
        }
    }

    /// Re-send the push identify because the notification permission just changed.
    ///
    /// Called from NotificationsManager when the prompt resolves. Without it the trait would
    /// keep saying whatever was true at startup: the prompt only appears over the lobby's
    /// Let's Go screens, which is always after the token resolved.
    #[func]
    pub fn refresh_push_identify(&mut self) {
        let token = self.push_token();
        if token.is_empty() {
            return;
        }
        self.emit_push_identify(token);
    }

    fn push_platform(&self) -> Option<PushPlatform> {
        match self.mobile_platform {
            Some(MobilePlatform::Android) => Some(PushPlatform::Android),
            Some(MobilePlatform::Ios) => Some(PushPlatform::Ios),
            None => None,
        }
    }

    fn push_token(&self) -> String {
        match self.mobile_platform {
            Some(MobilePlatform::Android) => DclAndroidPlugin::get_fcm_token().to_string(),
            Some(MobilePlatform::Ios) => DclIosPlugin::get_apns_token().to_string(),
            None => String::new(),
        }
    }

    fn push_permission_granted(&self) -> bool {
        match self.mobile_platform {
            Some(MobilePlatform::Android) => DclAndroidPlugin::has_notification_permission(),
            Some(MobilePlatform::Ios) => DclIosPlugin::has_notification_permission(),
            None => false,
        }
    }

    /// Build the push `identify` and queue it for the next flush.
    ///
    /// Pushed straight onto `serialized_events` rather than through `queue_event`, because that
    /// path builds a `track` body from a `SegmentEvent`. Both vectors drain through the same
    /// batch, so the EULA gate, size limits and retry buffer still apply — an identify queued
    /// before consent waits exactly like an event does.
    fn emit_push_identify(&mut self, token: String) {
        if !self.push_flag_resolved {
            tracing::debug!("[Push] identify held until the push-enabled flag resolves");
            self.push_identify_pending = Some(token);
            return;
        }
        if !self.push_enabled {
            tracing::debug!("[Push] identify skipped: registration disabled by flag");
            return;
        }
        let Some(platform) = self.push_platform() else {
            return;
        };
        let permission = if self.push_permission_granted() {
            "granted"
        } else {
            "denied"
        };
        if self.push_identify_sent.as_ref() == Some(&(token.clone(), permission.to_string())) {
            return;
        }

        let time = godot::classes::Time::singleton();
        let timezone = time
            .get_time_zone_from_system()
            .get("name")
            .map(|v| v.to_string())
            .unwrap_or_default();

        let traits = PushIdentifyTraits {
            platform,
            token: token.clone(),
            push_permission: permission.to_string(),
            app_version: self.common.renderer_version.clone(),
            locale: godot::classes::Os::singleton().get_locale().to_string(),
            timezone,
        };

        let body = build_segment_identify_body(
            self.user_id.clone(),
            traits,
            Utc::now(),
            Uuid::new_v4().to_string(),
        );
        let json_body = match serde_json::to_string(&body) {
            Ok(j) => j,
            Err(e) => {
                tracing::error!("[Push] failed to serialize identify: {}", e);
                return;
            }
        };

        if self.debug_level == 1 {
            tracing::info!("[Push] identify queued: {}", json_body);
        } else {
            tracing::info!(
                "[Push] identify queued (token_len={}, permission={})",
                token.len(),
                permission
            );
        }

        self.push_identify_sent = Some((token, permission.to_string()));
        self.serialized_events.push(json_body);
    }

    #[func]
    fn timer_timeout(&mut self) {
        // Polled BEFORE the consent gate on purpose: this only reads local state and queues,
        // nothing leaves the device until the gated send below. Behind the gate the sources
        // would go unread until the user taps through and their own deadlines had expired.
        self.poll_install_attribution();
        self.poll_tenjin_attribution();
        self.refresh_device_ids();

        if self.d1_retained_awaiting_ack && self.d1_retained_in_flight.lock().unwrap().is_none() {
            self.d1_retained_awaiting_ack = false;
            self.signals().d1_retained_delivered().emit();
        }

        // Consent gate: never ship anything until the user has accepted the EULA. Events keep
        // accumulating in `self.events` and will flow through once the gate opens.
        if !self.eula_accepted {
            return;
        }
        if self.device_ids.is_holding() {
            return;
        }

        self.process_and_send_events(false);
    }

    /// Polls both attribution mechanisms (Android only, auto-completes once settled) and
    /// queues the resulting event. Queuing is not sending — the consent gate still decides
    /// when anything leaves the device.
    fn poll_install_attribution(&mut self) {
        let Some(ref mut attribution) = self.install_attribution else {
            return;
        };
        let event = attribution.poll();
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

    /// Queues Tenjin's attribution once it settles. Same as above: queuing is not sending.
    fn poll_tenjin_attribution(&mut self) {
        let Some(result) = self.attribution.poll() else {
            return;
        };
        if self.resolved_campaign_token.is_empty() {
            if let Some(token) = result.campaign_token {
                self.resolved_campaign_token = token;
            }
        }
        self.queue_event("Attribution Init", result.event);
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

    /// Start resolving install attribution: Tenjin on both platforms, plus the GA4F deferred
    /// deep link and the Play install referrer on Android (issue #2670). GDScript calls this
    /// every launch until `campaigns.gd` sees it settle and sets `install_referrer_sent`.
    #[func]
    pub fn track_install_referrer(&mut self) {
        self.attribution.request_attribution();
        if !matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
            return;
        }
        if self.install_attribution.is_none() {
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
        self.install_attribution.is_some() || self.attribution.is_pending()
    }

    #[func]
    pub fn create_metrics(user_id: String, session_id: String) -> Gd<Metrics> {
        Gd::from_init_fn(|base| Self {
            user_id,
            common: SegmentEventCommonExplorerFields::new(session_id),
            write_key: "EAdAcIyGP6lIQAfpFF2BXpNzpj7XNWMm".into(),
            frame: Frame::new(),
            events: Vec::new(),
            serialized_events: Vec::new(),
            retry_buffer: Arc::new(Mutex::new(Vec::new())),
            mobile_platform: None,
            device_info: None,
            debug_level: 0,
            install_attribution: None,
            attribution: Attribution::default(),
            tracking_authorization_settled: false,
            device_ids: DeviceIdentifierReader::default(),
            resolved_campaign_token: String::new(),
            eula_accepted: false,
            firebase_init_queued: false,
            flush_timer: None,
            push_identify_sent: None,
            push_enabled: true,
            push_flag_resolved: false,
            push_identify_pending: None,
            android_pss_mb: Arc::new(AtomicI32::new(-1)),
            d1_retained_in_flight: Arc::new(Mutex::new(None)),
            d1_retained_awaiting_ack: false,
            base,
        })
    }

    #[func]
    pub fn update_realm(&mut self, realm: String) {
        self.common.realm = realm;
    }

    #[func]
    pub fn update_identity(&mut self, dcl_eth_address: String, dcl_is_guest: bool) {
        self.common.dcl_eth_address = dcl_eth_address;
        self.common.dcl_is_guest = dcl_is_guest;
    }

    #[func]
    pub fn update_position(&mut self, position: String) {
        let event = SegmentEvent::ExplorerMoveToParcel(
            position.clone(),
            SegmentEventExplorerMoveToParcel {
                old_parcel: self.common.position.clone(),
            },
        );
        self.queue_event("Explorer Move To Parcel", event);
        self.common.position = position;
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

    /// Segment accepted the queued `d1_retained_client`; GDScript marks it sent.
    #[signal]
    fn d1_retained_delivered();

    /// Applies the `d1_retained` rule (#3631, d1_retention.rs) to one app open. Takes the saved
    /// `d1_*` keys and returns the ones to write back (empty when nothing changed); a fired event
    /// comes back as `d1_retained_pending`, owed until `d1_retained_delivered`.
    #[func]
    #[allow(clippy::too_many_arguments)]
    pub fn check_d1_retained(
        &mut self,
        first_open_local_date: GString,
        first_open_utc_offset_minutes: i32,
        first_open_at: GString,
        sent: bool,
        ineligible: bool,
        existing_install: bool,
        start_kind: GString,
    ) -> VarDictionary {
        let state = D1State {
            first_open_local_date: first_open_local_date.to_string(),
            first_open_utc_offset_minutes,
            first_open_at: first_open_at.to_string(),
            sent,
            ineligible,
        };
        let now = Utc::now();
        let step = d1_retention::next_step(
            &state,
            existing_install,
            now,
            device_utc_offset_minutes(),
            &start_kind.to_string(),
        );
        let mut changes = VarDictionary::new();
        match step {
            D1Step::Wait => {}
            D1Step::StampFirstOpen {
                local_date,
                utc_offset_minutes,
                at,
            } => {
                changes.set("d1_first_open_local_date", local_date.as_str());
                changes.set("d1_first_open_utc_offset_minutes", utc_offset_minutes);
                changes.set("d1_first_open_at", at.as_str());
            }
            D1Step::MarkIneligible => changes.set("d1_ineligible", true),
            D1Step::Fire(event) => {
                let pending = PendingD1Retained {
                    message_id: Uuid::new_v4().to_string(),
                    created_at: now.to_rfc3339_opts(SecondsFormat::Millis, true),
                    event,
                };
                match serde_json::to_string(&pending) {
                    Ok(json) => changes.set("d1_retained_pending", json.as_str()),
                    Err(e) => {
                        tracing::error!("[Metrics] failed to serialize d1_retained: {}", e);
                        return changes;
                    }
                }
                self.queue_d1_retained(pending);
            }
        }
        changes
    }

    /// Re-queues a `d1_retained_client` an earlier launch fired but Segment never confirmed. Same
    /// message id, so Segment drops it if the earlier send did land.
    #[func]
    pub fn resend_d1_retained(&mut self, pending: GString) {
        match serde_json::from_str::<PendingD1Retained>(&pending.to_string()) {
            Ok(pending) => self.queue_d1_retained(pending),
            Err(e) => tracing::error!("[Metrics] unreadable pending d1_retained: {}", e),
        }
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

    /// A day was credited to the 7-day login streak (issue #3018). Called from
    /// StreakManager.credit_jump_in().
    #[func]
    pub fn track_login_streak_day_counted(&mut self, day: i32, is_guest: bool) {
        let event = SegmentEvent::LoginStreakDayCounted(SegmentEventLoginStreakDayCounted {
            day: day.max(0) as u32,
            is_guest,
        });
        self.queue_event("LOGIN_STREAK_DAY_COUNTED", event);
    }

    /// A D3 or D7 login-streak reward claim resolved (issue #3018). `reward` is "d3" or "d7",
    /// `result` is "success" or "error"; `error_code` is the raw rewards-server code (empty on
    /// success). Called from StreakModalController._on_streak_claim_resolved() once the claim
    /// request actually resolves (not when the modal is merely shown).
    #[func]
    pub fn track_login_streak_claim(&mut self, reward: String, result: String, error_code: String) {
        // Low-frequency event (at most a couple per day per player) — info-level is fine,
        // unlike a per-frame log; added to confirm this call actually reaches Rust after
        // LOGIN_STREAK_CLAIM was never once observed in the warehouse despite surrounding
        // click_button/screen_viewed events from the same tap landing fine.
        tracing::info!(
            "[Metrics] track_login_streak_claim reward={} result={} error_code={}",
            reward,
            result,
            error_code
        );
        let event = SegmentEvent::LoginStreakClaim(SegmentEventLoginStreakClaim {
            reward,
            result,
            error_code,
        });
        self.queue_event("LOGIN_STREAK_CLAIM", event);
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

        // The mobile plugins read brand/model/RAM straight from the OS; Godot's own getters
        // return "GenericDevice" / "" / -1 there.
        if let Some(info) = &self.device_info {
            event.device_brand = non_empty(info.device_brand.clone());
            event.device_model = non_empty(info.device_model.clone());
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
        self.refresh_device_ids();
        if self.device_ids.is_holding() {
            tracing::debug!("flush() deferred: waiting for the first Android ad id read");
            return;
        }

        tracing::debug!("Flushing metrics - forcing immediate send of all pending events");

        // Process all events with ignore_batch_limit = true
        self.process_and_send_events(true);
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
            if self.tracking_settled() {
                self.attribution.start(&self.user_id);
            }
            self.flush();
        }
    }

    #[func]
    pub fn get_eula_accepted(&self) -> bool {
        self.eula_accepted
    }

    /// The iOS ATT prompt (#3183): "shown", then "allowed" | "denied". Called from
    /// TrackingAuthorization; the ids and `att_status` are attached when the batch is built.
    #[func]
    pub fn track_att_prompt(&mut self, result: String) {
        let event = SegmentEvent::AttPrompt(SegmentEventAttPrompt { result });
        self.queue_event("ATT Prompt", event);
    }

    /// Registers the install with SKAdNetwork (iOS) on every launch, carrying the funnel steps
    /// this install saved on earlier launches. Before the EULA too: nothing goes to Tenjin, and
    /// Apple sends an anonymous postback only for an install that came from an ad.
    #[func]
    pub fn register_skan_install(
        &mut self,
        eula_accepted: bool,
        first_move: bool,
        first_social: bool,
        d1_retained: bool,
    ) {
        let reached = [
            (eula_accepted, ConversionStep::EulaAccepted),
            (first_move, ConversionStep::FirstMove),
            (first_social, ConversionStep::FirstSocial),
            (d1_retained, ConversionStep::D1Retained),
        ];
        self.attribution.register_conversion_value(
            reached
                .into_iter()
                .filter_map(|(done, step)| done.then_some(step)),
        );
    }

    /// Called from TrackingAuthorization once the ATT prompt resolved or was not needed. Starts
    /// Tenjin if the EULA gate is already open, and re-reads the ids so the identify carries a
    /// newly allowed IDFA right away.
    #[func]
    pub fn set_tracking_authorization_settled(&mut self) {
        self.tracking_authorization_settled = true;
        if self.eula_accepted {
            self.attribution.start(&self.user_id);
        }
        self.refresh_device_ids();
    }

    /// Fire an `eula_accepted` event through Firebase Analytics (Android only). Intended to be
    /// called from GDScript right after `set_eula_accepted(true)` so this event itself respects
    /// the consent gate (we never log it before the user has actually accepted).
    #[func]
    pub fn track_eula_accepted(&mut self) {
        if !self.eula_accepted {
            return;
        }
        self.attribution.track_event("eula_accepted");
        self.attribution
            .reach_conversion_step(ConversionStep::EulaAccepted);
        if !matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
            return;
        }
        if self.debug_level > 0 {
            tracing::debug!("[Metrics] Firebase event 'eula_accepted'");
        }
        DclAndroidPlugin::log_firebase_event(GString::from("eula_accepted"), GString::new());
    }

    /// Fire a `login` event through Firebase Analytics (Android only).
    /// `dcl_eth_address` and `is_guest` are passed directly from the `wallet_connected` signal
    /// because `common.dcl_eth_address` is only updated later via `update_identity`.
    #[func]
    pub fn track_login(&mut self, dcl_eth_address: String, is_guest: bool) {
        if !self.eula_accepted {
            return;
        }
        self.attribution.track_event("login_success");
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
        DclAndroidPlugin::log_firebase_event(
            GString::from("login_success"),
            GString::from(&params_str),
        );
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
        let tenjin_sent = self.attribution.track_event("first_move_in_world");
        if tenjin_sent {
            self.attribution
                .reach_conversion_step(ConversionStep::FirstMove);
        }
        if !matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
            return tenjin_sent;
        }
        let params = serde_json::json!({
            "position": self.common.position,
            "realm": self.common.realm,
            "is_guest": self.common.dcl_is_guest,
        });
        let params_str = params.to_string();
        if self.debug_level > 0 {
            tracing::debug!(
                "[Metrics] Firebase event 'first_move_in_world': {}",
                params_str
            );
        }
        DclAndroidPlugin::log_firebase_event(
            GString::from("first_move_in_world"),
            GString::from(&params_str),
        )
    }

    /// Fire the `first_social_action` Firebase event (Android only). `action` is one of `emote`,
    /// `friend_request`, `friend_accept`, `chat`. Once per install is the caller's job: persist
    /// its flag ONLY on `true`, same contract as `track_first_move_in_world`. `is_guest` comes
    /// from the caller because `common.dcl_is_guest` is false for thirdweb (Play-as-Guest) guests.
    #[func]
    pub fn track_first_social_action(&mut self, action: String, is_guest: bool) -> bool {
        if !self.eula_accepted {
            return false;
        }
        let tenjin_sent = self.attribution.track_event("first_social_action");
        if tenjin_sent {
            self.attribution
                .reach_conversion_step(ConversionStep::FirstSocial);
        }
        if !matches!(self.mobile_platform, Some(MobilePlatform::Android)) {
            return tenjin_sent;
        }
        let params = serde_json::json!({
            "action": action,
            "is_guest": is_guest,
            "dcl_eth_address": self.common.dcl_eth_address,
        });
        let params_str = params.to_string();
        if self.debug_level > 0 {
            tracing::debug!(
                "[Metrics] Firebase event 'first_social_action': {}",
                params_str
            );
        }
        DclAndroidPlugin::log_firebase_event(
            GString::from("first_social_action"),
            GString::from(&params_str),
        )
    }

    /// Tenjin custom event `d1_retained` (#3633), which also raises the SKAN conversion value
    /// on iOS. Called by AnalyticsController once Segment's `d1_retained_client` fired; persist the
    /// flag only on `true` (false until the EULA is accepted and Tenjin has started).
    #[func]
    pub fn track_d1_retained_tenjin(&mut self) -> bool {
        if !self.eula_accepted {
            return false;
        }
        let sent = self.attribution.track_event("d1_retained");
        if sent {
            self.attribution
                .reach_conversion_step(ConversionStep::D1Retained);
        }
        sent
    }

    /// Firebase Analytics event `d1_retained` (#3633). Same contract as
    /// `track_d1_retained_tenjin`: persist the flag only on `true`.
    #[func]
    pub fn track_d1_retained_firebase(&mut self, first_open_local_date: String) -> bool {
        if !self.eula_accepted {
            return false;
        }
        let params = serde_json::json!({ "first_open_local_date": first_open_local_date });
        self.log_firebase_event("d1_retained", &params.to_string())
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

    fn process_and_send_events(&mut self, ignore_batch_limit: bool) {
        // Re-enqueue anything a previous send failed to deliver, BEFORE the empty-check below, so
        // a retry still fires even when no new events were produced this tick. The buffered JSON
        // keeps its original timestamp/messageId, so re-sends preserve event time and dedup.
        {
            let mut retry = self.retry_buffer.lock().unwrap();
            if !retry.is_empty() {
                tracing::debug!("Re-queuing {} events from retry buffer", retry.len());
                self.serialized_events.append(&mut retry);
            }
        }

        tracing::debug!(
            "process_and_send_events: events={}, serialized={}, ignore_limit={}",
            self.events.len(),
            self.serialized_events.len(),
            ignore_batch_limit
        );

        if self.events.is_empty() && self.serialized_events.is_empty() {
            tracing::debug!("No events to process, returning early");
            return;
        }

        let http_requester = DclGlobal::singleton()
            .bind_mut()
            .get_http_requester()
            .bind_mut()
            .get_http_queue_requester();

        let mut accumulated_length: usize = self.serialized_events.iter().map(|s| s.len()).sum();

        tracing::debug!("Starting event processing loop");
        while let Some(queued) = self.events.pop() {
            let raw_event = build_segment_event_batch_item(
                self.user_id.clone(),
                &self.common,
                queued.event,
                queued.created_at,
                queued.message_id,
                self.device_ids.current(),
            );

            let json_body =
                serde_json::to_string(&raw_event).expect("Failed to serialize event body");

            if json_body.len() > SEGMENT_EVENT_SIZE_LIMIT_BYTES {
                tracing::error!("Event too large: {}", json_body.len());
                continue;
            }

            if !ignore_batch_limit
                && accumulated_length + json_body.len() > SEGMENT_BATCH_SIZE_LIMIT_BYTES
            {
                let http_requester = http_requester.clone();
                let write_key = self.write_key.clone();
                let serialized_events = std::mem::take(&mut self.serialized_events);
                let retry_buffer = self.retry_buffer.clone();
                let d1_retained_in_flight = self.d1_retained_in_flight.clone();
                TokioRuntime::spawn(async move {
                    Self::send_segment_batch(
                        http_requester,
                        &write_key,
                        serialized_events,
                        retry_buffer,
                        d1_retained_in_flight,
                    )
                    .await;
                });

                // This event is queued until the next time is available to send events
                self.serialized_events.push(json_body);
                return;
            }

            accumulated_length += json_body.len();
            self.serialized_events.push(json_body);
        }

        tracing::debug!(
            "Event processing loop complete. Serialized events: {}",
            self.serialized_events.len()
        );

        if !self.serialized_events.is_empty() {
            let http_requester = http_requester.clone();
            let write_key = self.write_key.clone();
            let serialized_events = std::mem::take(&mut self.serialized_events);
            let retry_buffer = self.retry_buffer.clone();
            let d1_retained_in_flight = self.d1_retained_in_flight.clone();
            tracing::debug!(
                "Spawning async task to send {} events",
                serialized_events.len()
            );
            TokioRuntime::spawn(async move {
                Self::send_segment_batch(
                    http_requester,
                    &write_key,
                    serialized_events,
                    retry_buffer,
                    d1_retained_in_flight,
                )
                .await;
            });
        } else {
            tracing::debug!("No serialized events to send");
        }
    }
}

impl Metrics {
    /// Tenjin only starts once iOS has the ATT answer (#3183). Started before it, its first
    /// session goes out without the IDFA the player may be about to allow.
    fn tracking_settled(&self) -> bool {
        self.tracking_authorization_settled
            || !DclIosPlugin::is_available()
            || DclIosPlugin::get_tracking_authorization_status()
                .is_none_or(|status| status != "not_determined")
    }

    /// Logs a Firebase Analytics event through the platform's plugin. Android only for now;
    /// false where there is no Firebase, so one-shot callers keep their flag.
    fn log_firebase_event(&self, name: &str, params_json: &str) -> bool {
        if self.debug_level > 0 {
            tracing::debug!("[Metrics] Firebase event '{}': {}", name, params_json);
        }
        match self.mobile_platform {
            Some(MobilePlatform::Android) => DclAndroidPlugin::log_firebase_event(
                GString::from(name),
                GString::from(params_json),
            ),
            _ => false,
        }
    }

    fn refresh_device_ids(&mut self) {
        self.device_ids.refresh();
        self.queue_device_identify_if_changed();
    }

    /// Queues the device-identifier identify (#3272) when the ids changed: once per launch, then
    /// again when ATT is answered, Tenjin starts or the player changes ad tracking in Settings.
    /// Rides `serialized_events` like the push identify, so it waits behind the EULA gate too.
    fn queue_device_identify_if_changed(&mut self) {
        let Some(ids) = self.device_ids.take_changed() else {
            return;
        };
        let body = build_segment_device_identify_body(
            self.user_id.clone(),
            &ids,
            Utc::now(),
            Uuid::new_v4().to_string(),
        );
        match serde_json::to_string(&body) {
            Ok(json_body) => {
                // Never the body: it holds the ids themselves.
                tracing::debug!("[Metrics] device identifiers identify queued");
                self.serialized_events.push(json_body);
            }
            Err(e) => tracing::error!("[Metrics] failed to serialize device identify: {}", e),
        }
    }

    /// Stamp an event with its creation time and a stable message id, print it in debug mode, and
    /// queue it for the next flush. Every event path goes through here so the per-event
    /// `timestamp`/`messageId` are captured at creation — NOT at flush, which is what preserves
    /// chronology and makes retries deduplicable.
    fn queue_event(&mut self, event_name: &str, event: SegmentEvent) {
        let created_at = Utc::now();
        let message_id = Uuid::new_v4().to_string();
        self.debug_print_event(event_name, &event, created_at, &message_id);
        self.events.push(QueuedSegmentEvent {
            event,
            created_at,
            message_id,
        });
    }

    /// Queues `d1_retained_client` with the id and time it fired with, and watches for the answer.
    fn queue_d1_retained(&mut self, pending: PendingD1Retained) {
        let created_at = DateTime::parse_from_rfc3339(&pending.created_at)
            .map(|t| t.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now());
        tracing::info!(
            "[Metrics] d1_retained_client queued ({})",
            pending.message_id
        );
        let event = SegmentEvent::D1Retained(pending.event);
        self.debug_print_event(
            "d1_retained_client",
            &event,
            created_at,
            &pending.message_id,
        );
        *self.d1_retained_in_flight.lock().unwrap() = Some(pending.message_id.clone());
        self.d1_retained_awaiting_ack = true;
        self.events.push(QueuedSegmentEvent {
            event,
            created_at,
            message_id: pending.message_id,
        });
    }

    /// Print debug information for a queued event (full JSON when enabled), using the same
    /// creation metadata that will actually be sent so the log mirrors the real payload.
    fn debug_print_event(
        &self,
        event_name: &str,
        event: &SegmentEvent,
        created_at: DateTime<Utc>,
        message_id: &str,
    ) {
        if self.debug_level == 0 {
            return; // Disabled
        }

        // Build the complete event as it would be sent to Segment
        let event_body = build_segment_event_batch_item(
            self.user_id.clone(),
            &self.common,
            event.clone(),
            created_at,
            message_id.to_string(),
            // Not the device ids: the debug print goes to the log.
            None,
        );

        let json = serde_json::to_string_pretty(&event_body)
            .unwrap_or_else(|e| format!("<serialization error: {}>", e));

        tracing::debug!("[Metrics] Event queued: {}\n{}", event_name, json);
    }

    fn populate_event_metrics(&self, event: &mut SegmentEvent) {
        if let SegmentEvent::PerformanceMetrics(metrics) = event {
            // Fetch dynamic mobile metrics ONLY when event is about to be sent
            let mobile_metrics = match self.mobile_platform {
                Some(MobilePlatform::Ios) => DclIosPlugin::get_mobile_metrics_internal(),
                Some(MobilePlatform::Android) => {
                    // PSS sampled by the previous refresh (one event old).
                    let mut m = DclAndroidPlugin::get_battery_metrics_internal();
                    if let Some(m) = m.as_mut() {
                        m.memory_usage = self.android_pss_mb.load(Ordering::Relaxed);
                    }
                    refresh_pss_in_background(self.android_pss_mb.clone());
                    m
                }
                None => None,
            };

            // Populate mobile metrics
            if let Some(mobile_metrics) = mobile_metrics {
                metrics.memory_usage = mobile_metrics.memory_usage;
                metrics.device_temperature_celsius =
                    Some(mobile_metrics.device_temperature_celsius);
                metrics.device_thermal_state = if mobile_metrics.device_thermal_state.is_empty() {
                    None
                } else {
                    Some(mobile_metrics.device_thermal_state)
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
                metrics.device_brand = if device_info.device_brand.is_empty() {
                    None
                } else {
                    Some(device_info.device_brand.clone())
                };
                metrics.device_model = if device_info.device_model.is_empty() {
                    None
                } else {
                    Some(device_info.device_model.clone())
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
                let config = global_bind.config.clone();
                let gpu_score = config.get("benchmark_gpu_score");
                if let Ok(score) = gpu_score.try_to::<f64>() {
                    if score > 0.0 {
                        metrics.benchmark_gpu_score = Some(score as f32);
                    }
                }

                // Optimized asset counters
                let opt_scenes = content_provider_bind.get_optimized_scene_count();
                let rt_scenes = content_provider_bind.get_runtime_scene_count();
                let opt_wearables = content_provider_bind.get_optimized_wearable_count();
                let rt_wearables = content_provider_bind.get_runtime_wearable_count();

                metrics.optimized_scene_count = Some(opt_scenes);
                metrics.runtime_scene_count = Some(rt_scenes);
                metrics.optimized_wearable_count = Some(opt_wearables);
                metrics.runtime_wearable_count = Some(rt_wearables);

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

    async fn send_segment_batch(
        http_requester: Arc<HttpQueueRequester>,
        write_key: &str,
        events: Vec<String>,
        retry_buffer: Arc<Mutex<Vec<String>>>,
        d1_retained_in_flight: Arc<Mutex<Option<String>>>,
    ) {
        // Log the events being sent
        tracing::debug!("Sending segment batch with {} events", events.len());

        // Parse and log each event name
        for (idx, event) in events.iter().enumerate() {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(event) {
                if let Some(event_name) = parsed.get("event").and_then(|v| v.as_str()) {
                    tracing::debug!("  Event {}: {}", idx + 1, event_name);
                }
            }
        }

        // Batch-level `sentAt`, stamped at the actual moment of sending. Segment pairs this with
        // each event's `timestamp` (stored as `originalTimestamp`) to correct device clock skew:
        // canonical `timestamp` = receivedAt - (sentAt - originalTimestamp).
        let sent_at = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
        let json_body = format!(
            "{{\"writeKey\":\"{}\",\"sentAt\":\"{}\",\"batch\":[{}]}}",
            write_key,
            sent_at,
            events.join(",")
        );

        let request = RequestOption::new(
            0,
            "https://api.segment.io/v1/batch".into(),
            http::Method::POST,
            ResponseType::AsString,
            Some(json_body.as_bytes().to_vec()),
            Some(HashMap::from([(
                "Content-Type".to_string(),
                "application/json".to_string(),
            )])),
            None,
        );
        let result = http_requester.request(request, 0).await;
        if result
            .as_ref()
            .is_ok_and(|response| response.status_code.is_success())
        {
            let mut in_flight = d1_retained_in_flight.lock().unwrap();
            if in_flight
                .as_ref()
                .is_some_and(|id| events.iter().any(|e| e.contains(id.as_str())))
            {
                *in_flight = None;
            }
        }
        if let Err(err) = result {
            // Transport failure (offline, timeout, DNS…). Buffer the events so the next flush
            // retries them instead of dropping data. HTTP 4xx/5xx responses arrive as Ok here and
            // are NOT retried, which avoids spinning forever on a permanently-rejected payload.
            let count = events.len();
            let mut retry = retry_buffer.lock().unwrap();
            retry.extend(events);
            if retry.len() > MAX_RETRY_BUFFER_EVENTS {
                let overflow = retry.len() - MAX_RETRY_BUFFER_EVENTS;
                retry.drain(0..overflow);
                tracing::warn!(
                    "Segment retry buffer exceeded {} events; dropped {} oldest",
                    MAX_RETRY_BUFFER_EVENTS,
                    overflow
                );
            }
            tracing::warn!(
                "Failed to send segment batch ({} events); buffered for retry (buffer now {}): {:?}",
                count,
                retry.len(),
                err
            );
        } else {
            tracing::debug!("Segment batch sent successfully");
        }
    }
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
