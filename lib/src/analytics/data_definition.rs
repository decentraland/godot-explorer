use chrono::{DateTime, SecondsFormat, Utc};
use godot::{
    classes::{Os, Time},
    obj::Singleton,
};
use serde::Serialize;

#[derive(Serialize)]
pub struct SegmentMetricEventBody {
    #[serde(rename = "type")]
    r#type: String,
    event: String,
    #[serde(rename = "userId")]
    user_id: String,
    // Client-generated unique id. Segment deduplicates on this (>=24h window, ~170d in
    // practice), which makes retries idempotent. Must be <100 chars — a UUID v4 is 36.
    #[serde(rename = "messageId")]
    message_id: String,
    // Segment-reserved event time, captured when the event was created on the device (NOT at
    // flush). Segment stores this as `originalTimestamp` and, together with the batch-level
    // `sentAt`, corrects device clock skew into the canonical `timestamp` column.
    timestamp: String,
    properties: serde_json::Value,
    // Segment's `context.device`, only on the events that carry device identifiers (#3272).
    #[serde(skip_serializing_if = "Option::is_none")]
    context: Option<serde_json::Value>,
}

/// A Segment `identify` call.
///
/// The explorer has only ever sent `track`, so this is the first non-track type in the codebase.
/// It exists because push needs a *current-state* record per user rather than an append-only
/// event: `identify` traits land in the warehouse's `users` table, one row per `userId` holding
/// the latest values, which is what an audience query can join against. The same trait sent as a
/// track property would sit in an events table where "the token this user has right now" is a
/// window function over history instead of a column.
///
/// `/v1/batch` accepts mixed types in one array, so these ride the existing batching, retry
/// buffer and EULA gate untouched.
#[derive(Serialize)]
pub struct SegmentIdentifyBody {
    #[serde(rename = "type")]
    r#type: String,
    #[serde(rename = "userId")]
    user_id: String,
    #[serde(rename = "messageId")]
    message_id: String,
    timestamp: String,
    traits: serde_json::Value,
    // Segment's spec puts push tokens at `context.device.token`; downstream push destinations
    // look there rather than in traits. We send both — the trait is what our own audience
    // queries read out of the warehouse.
    context: serde_json::Value,
}

/// Which push transport this install is addressable on. Each keeps its own token trait
/// (`fcm_token` / `apns_token`) so an audience query never has to guess a token's provider.
#[derive(Clone, Copy)]
pub enum PushPlatform {
    Android,
    Ios,
}

impl PushPlatform {
    fn name(self) -> &'static str {
        match self {
            PushPlatform::Android => "android",
            PushPlatform::Ios => "ios",
        }
    }

    fn token_trait(self) -> &'static str {
        match self {
            PushPlatform::Android => "fcm_token",
            PushPlatform::Ios => "apns_token",
        }
    }
}

/// Traits describing this install's ability to receive push.
///
/// Sent on every launch regardless of whether permission was granted: the denied rows are the
/// denominator: without them "how many users can we reach" has no answer, only a numerator.
pub struct PushIdentifyTraits {
    pub platform: PushPlatform,
    /// FCM registration token, or the APNs device token as hex; empty when the device cannot
    /// receive push at all.
    pub token: String,
    /// "granted" | "denied" — the app-level POST_NOTIFICATIONS / UNAuthorizationStatus answer.
    pub push_permission: String,
    /// Explorer release, so a campaign can be held back from versions that mishandle a deeplink.
    pub app_version: String,
    /// OS locale, e.g. "es_AR".
    pub locale: String,
    /// IANA-ish timezone name reported by the OS. Stored from day one even though v1 does not
    /// schedule in local time — it cannot be backfilled later.
    pub timezone: String,
}

pub fn build_segment_identify_body(
    user_id: String,
    traits: PushIdentifyTraits,
    created_at: DateTime<Utc>,
    message_id: String,
) -> SegmentIdentifyBody {
    let iso_ts = created_at.to_rfc3339_opts(SecondsFormat::Millis, true);

    SegmentIdentifyBody {
        r#type: "identify".to_string(),
        user_id,
        message_id,
        timestamp: iso_ts.clone(),
        traits: serde_json::json!({
            traits.platform.token_trait(): traits.token,
            "push_platform": traits.platform.name(),
            "push_permission": traits.push_permission,
            "app_version": traits.app_version,
            "locale": traits.locale,
            "timezone": traits.timezone,
            "client_timestamp": iso_ts,
        }),
        context: serde_json::json!({
            "device": {
                "token": traits.token,
                "type": traits.platform.name(),
            }
        }),
    }
}

/// Marketing device identifiers (#3272): the keys Tenjin and Google Ads join installs on.
///
/// Read from the platform when a batch is built, not when the event is queued, so an event
/// queued before the ATT answer still ships the IDFA the player then allowed. Every id is
/// optional: the IDFA only exists once ATT is authorized, the GAID not at all once the player
/// deleted it, Tenjin's id only once Tenjin started.
#[derive(Clone, Debug, PartialEq)]
pub enum DeviceIdentifiers {
    Ios {
        idfv: Option<String>,
        idfa: Option<String>,
        // "authorized" | "denied" | "restricted" | "not_determined"
        att_status: String,
        tenjin_analytics_installation_id: Option<String>,
    },
    Android {
        gaid: Option<String>,
        app_set_id: Option<String>,
        limit_ad_tracking: bool,
        tenjin_analytics_installation_id: Option<String>,
    },
}

/// Which identifiers an event carries (#3272 placement). `session_id` joins everything else.
#[derive(Clone, Copy)]
enum IdentifierSet {
    /// `identify` and `System Info Report`.
    All,
    /// `App Opened`: re-read on every open, which is where a change in Settings shows up.
    AdTracking,
    /// `ATT Prompt`: the first IDFA without waiting for the next open.
    AttPrompt,
    /// `Install Attribution` (Android): the install-level join with the Play referrer.
    InstallAttribution,
}

impl IdentifierSet {
    fn keys(self) -> &'static [&'static str] {
        match self {
            IdentifierSet::All => &[
                "idfv",
                "idfa",
                "att_status",
                "gaid",
                "app_set_id",
                "limit_ad_tracking",
                "tenjin_analytics_installation_id",
            ],
            IdentifierSet::AdTracking => &["idfa", "gaid", "att_status", "limit_ad_tracking"],
            IdentifierSet::AttPrompt => &["idfv", "idfa", "att_status"],
            IdentifierSet::InstallAttribution => &["gaid", "app_set_id"],
        }
    }

    fn for_event(event: &SegmentEvent) -> Option<Self> {
        match event {
            SegmentEvent::SystemInfoReport(_) => Some(IdentifierSet::All),
            SegmentEvent::AppOpened(_) => Some(IdentifierSet::AdTracking),
            SegmentEvent::AttPrompt(_) => Some(IdentifierSet::AttPrompt),
            SegmentEvent::InstallAttribution(_) => Some(IdentifierSet::InstallAttribution),
            _ => None,
        }
    }
}

const ZERO_ID: &str = "00000000-0000-0000-0000-000000000000";

/// An id as the platform reported it, or `None` when it is empty or all zeros — the value iOS
/// and Android hand out in place of an ad id the player withheld.
pub fn non_zero_id(value: Option<String>) -> Option<String> {
    value.filter(|v| !v.is_empty() && v != ZERO_ID)
}

impl DeviceIdentifiers {
    /// iOS: tracking not authorized. Android: the ads ID was deleted or the player opted out.
    fn limit_ad_tracking(&self) -> bool {
        match self {
            DeviceIdentifiers::Ios { att_status, .. } => att_status != "authorized",
            DeviceIdentifiers::Android {
                limit_ad_tracking, ..
            } => *limit_ad_tracking,
        }
    }

    /// This platform's identifiers within `set`. A missing id is an explicit `null`, so the
    /// warehouse column stays typed; the other platform's keys are left out.
    fn properties(&self, set: IdentifierSet) -> serde_json::Map<String, serde_json::Value> {
        let mut all = serde_json::Map::new();
        let limit_ad_tracking = self.limit_ad_tracking();
        match self {
            DeviceIdentifiers::Ios {
                idfv,
                idfa,
                att_status,
                tenjin_analytics_installation_id,
            } => {
                all.insert("idfv".into(), idfv.clone().into());
                all.insert("idfa".into(), idfa.clone().into());
                all.insert("att_status".into(), att_status.clone().into());
                all.insert(
                    "tenjin_analytics_installation_id".into(),
                    tenjin_analytics_installation_id.clone().into(),
                );
            }
            DeviceIdentifiers::Android {
                gaid,
                app_set_id,
                tenjin_analytics_installation_id,
                ..
            } => {
                all.insert("gaid".into(), gaid.clone().into());
                all.insert("app_set_id".into(), app_set_id.clone().into());
                all.insert(
                    "tenjin_analytics_installation_id".into(),
                    tenjin_analytics_installation_id.clone().into(),
                );
            }
        }
        all.insert("limit_ad_tracking".into(), limit_ad_tracking.into());
        all.retain(|key, _| set.keys().contains(&key.as_str()));
        all
    }

    /// Segment's standard `context.device` fields, which its destinations read the ad id from.
    /// Whatever goes here can reach ad destinations, so the IDFV only rides along once tracking
    /// is authorized, and the App Set ID never (Google bars it from ads measurement). Both stay
    /// in the properties and traits for our own warehouse.
    fn segment_context(&self) -> serde_json::Value {
        let (device_type, id, advertising_id) = match self {
            DeviceIdentifiers::Ios {
                idfv,
                idfa,
                att_status,
                ..
            } => {
                let idfv = idfv.as_ref().filter(|_| att_status == "authorized");
                ("ios", idfv, idfa.as_ref())
            }
            DeviceIdentifiers::Android { gaid, .. } => ("android", None, gaid.as_ref()),
        };
        let mut device = serde_json::json!({
            "type": device_type,
            "adTrackingEnabled": !self.limit_ad_tracking(),
        });
        if let Some(id) = id {
            device["id"] = id.clone().into();
        }
        if let Some(advertising_id) = advertising_id {
            device["advertisingId"] = advertising_id.clone().into();
        }
        serde_json::json!({ "device": device })
    }
}

/// The device-identifier `identify` (#3272): one row per install in the warehouse `users` table
/// with the latest ids. Separate from the push identify, which only goes out under its flag.
pub fn build_segment_device_identify_body(
    user_id: String,
    ids: &DeviceIdentifiers,
    created_at: DateTime<Utc>,
    message_id: String,
) -> SegmentIdentifyBody {
    let iso_ts = created_at.to_rfc3339_opts(SecondsFormat::Millis, true);
    let mut traits = ids.properties(IdentifierSet::All);
    traits.insert("client_timestamp".into(), iso_ts.clone().into());

    SegmentIdentifyBody {
        r#type: "identify".to_string(),
        user_id,
        message_id,
        timestamp: iso_ts,
        traits: serde_json::Value::Object(traits),
        context: ids.segment_context(),
    }
}

#[derive(Serialize)]
// Same for all events sent from the explorer
pub struct SegmentEventCommonExplorerFields {
    // User’s wallet id, even for guests.
    pub dcl_eth_address: String,
    // If the user is a guest or not.
    pub dcl_is_guest: bool,
    // Realm where the user is connected.
    pub realm: String,
    // Current user position.
    pub position: String,
    // What type of client was used to render the world (Web/Native/VR)
    pub dcl_renderer_type: String,
    // Explorer’s unique session id.
    pub session_id: String,
    // Explorer’s release used.
    pub renderer_version: String,
    // Device UTC offset in minutes, where `local = utc + offset` (-180 in Buenos Aires,
    // 330 in India). Minutes, not hours, so half-hour zones land exactly.
    pub utc_offset_minutes: i32,
}

/// Device UTC offset in minutes (`local = utc + offset`), read from the OS wall clock.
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

impl SegmentEventCommonExplorerFields {
    pub fn new(session_id: String) -> Self {
        let dcl_renderer_type = format!("dao-godot-{}", Os::singleton().get_name());

        Self {
            dcl_eth_address: "unauthenticated".into(),
            dcl_is_guest: false,
            realm: "no-realm".into(),
            position: "no-position".into(),
            dcl_renderer_type,
            session_id,
            renderer_version: env!("GODOT_EXPLORER_VERSION").into(),
            // Resolved once at startup, like `renderer_version`. A mid-session DST flip is a
            // rounding error next to the UTC-day cut this field exists to correct.
            utc_offset_minutes: device_utc_offset_minutes(),
        }
    }
}

#[derive(Clone)]
pub enum SegmentEvent {
    PerformanceMetrics(Box<SegmentEventPerformanceMetrics>),
    ExplorerError(SegmentEventExplorerError),
    ExplorerSceneLoadTimes(SegmentEventExplorerSceneLoadTimes),
    ExplorerMoveToParcel(String, SegmentEventExplorerMoveToParcel),
    SystemInfoReport(SegmentEventSystemInfoReport),
    ChatMessageSent(SegmentEventChatMessageSent),
    ClickButton(SegmentEventClickButton),
    ScreenViewed(SegmentEventScreenViewed),
    RequestFriend(SegmentEventRequestFriend),
    AcceptFriend(SegmentEventAcceptFriend),
    BlockUser(SegmentEventBlockUser),
    Unfriend(SegmentEventUnfriend),
    InstallAttribution(SegmentEventInstallAttribution),
    FirebaseInit(SegmentEventFirebaseInit),
    AttributionInit(SegmentEventAttributionInit),
    AttestationAttempt(SegmentEventAttestationAttempt),
    AttestationSessionCacheLoaded(SegmentEventAttestationSessionCacheLoaded),
    IosStoreKitEnvironment(SegmentEventIosStoreKitEnvironment),
    // Loading-pipeline funnel + diagnostics, emitted as a SINGLE "Loading Event"
    // discriminated by `type` and correlated across one full load by `loading_id`
    // (see SegmentEventLoading). Boxed: it is the largest variant by far.
    Loading(Box<SegmentEventLoading>),
    GuestWalletCreation(SegmentEventGuestWalletCreation),
    ReviewPrompted(SegmentEventReviewPrompted),
    LoginStreakDayCounted(SegmentEventLoginStreakDayCounted),
    LoginStreakClaim(SegmentEventLoginStreakClaim),
    RequestResult(SegmentEventRequestResult),
    PulseDisconnected(SegmentEventPulseDisconnected),
    ConnectionLost(SegmentEventConnectionLost),
    SceneLocaleRequested(SegmentEventSceneLocaleRequested),
    PushOpened(SegmentEventPushOpened),
    AppOpened(SegmentEventAppOpened),
    AttPrompt(SegmentEventAttPrompt),
}

/// SCENE_LOCALE_REQUESTED (#2707): a scene subscribed to the player's language.
#[derive(Serialize, Clone)]
pub struct SegmentEventSceneLocaleRequested {
    // Scene entity id.
    pub scene_id: String,
    // BCP-47 app locale reported to the scene (e.g. "pt-BR").
    pub locale: String,
}

/// Cross-system correlation anchor. The ONLY Segment event that carries the Firebase Analytics
/// app instance id — analysts pivot from Segment → Firebase via this event's `session_id` +
/// `firebase_user_id` pair. The inverse pivot (Firebase → Segment) uses the `user_id` /
/// `session_id` user properties that the plugin seeds on every Firebase event.
///
/// Only queued when `firebase_user_id` is non-empty (see `_on_firebase_app_instance_id_ready` in
/// metrics.rs); a missing id is logged as a `tracing::error!` and the event is skipped.
#[derive(Serialize, Clone)]
pub struct SegmentEventFirebaseInit {
    // Firebase Analytics app instance id (ga_pseudo_user_id). Guaranteed non-empty at queue time.
    pub firebase_user_id: String,
}

/// Tenjin's view of the install, queued once when its attribution info settles. `userId` on
/// the envelope is the Tenjin customer user id, so Snowflake joins it to the rest of the
/// session without a separate id.
#[derive(Serialize, Clone)]
pub struct SegmentEventAttributionInit {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ad_network: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub campaign_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub campaign_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub click_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub creative_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deferred_deeplink_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub campaign_token: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventPerformanceMetrics {
    // Total number of frames measured for this event.
    pub samples: u32,
    // Total length of the performance report.
    pub total_time: f32,
    // Amount of hiccups in 1000 frames.
    pub hiccups_in_thousand_frames: u32,
    // Total time length of hiccups measured in seconds.
    pub hiccups_time: f32,
    // Minimum delta (difference) between frames in milliseconds
    pub min_frame_time: f32,
    // Maximum delta (difference) between frames in milliseconds
    pub max_frame_time: f32,
    // Average delta (difference) between frames in milliseconds
    pub mean_frame_time: f32,
    // Median delta (difference) between frames in milliseconds
    pub median_frame_time: f32,
    // Percentile 1 of the delta (difference) between frames in milliseconds
    pub p1_frame_time: f32,
    // Percentile 5 of the delta (difference) between frames in milliseconds
    pub p5_frame_time: f32,
    // Percentile 10 of the delta (difference) between frames in milliseconds
    pub p10_frame_time: f32,
    // Percentile 20 of the delta (difference) between frames in milliseconds
    pub p20_frame_time: f32,
    // Percentile 50 of the delta (difference) between frames in milliseconds
    pub p50_frame_time: f32,
    // Percentile 75 of the delta (difference) between frames in milliseconds
    pub p75_frame_time: f32,
    // Percentile 80 of the delta (difference) between frames in milliseconds
    pub p80_frame_time: f32,
    // Percentile 90 of the delta (difference) between frames in milliseconds
    pub p90_frame_time: f32,
    // Percentile 95 of the delta (difference) between frames in milliseconds
    pub p95_frame_time: f32,
    // Percentile 99 of the delta (difference) between frames in milliseconds
    pub p99_frame_time: f32,
    // How many users where nearby the current user
    pub player_count: i32,
    // Javascript heap memory used by the scenes in megabytes
    pub used_jsheap_size: i32,
    // Memory used only by the explorer in kilo bytes (or populated from mobile metrics)
    pub memory_usage: i32,
    // Mobile device info (static - doesn't change during runtime)
    // Device brand (e.g., "Apple", "Samsung")
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device_brand: Option<String>,
    // Device model (e.g., "iPhone 15 Pro", "Galaxy A53")
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device_model: Option<String>,
    // OS version (e.g., "iOS 17.0", "Android 15.0")
    #[serde(skip_serializing_if = "Option::is_none")]
    pub os_version: Option<String>,
    // Total device RAM in megabytes
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_ram_mb: Option<u32>,

    // Mobile metrics (dynamic - changes during runtime)
    // Device temperature in Celsius
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device_temperature_celsius: Option<f32>,
    // Device thermal state (nominal/fair/serious/critical)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device_thermal_state: Option<String>,
    // Battery percentage (0-100)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub battery_percent: Option<f32>,
    // Battery charging state (unknown/unplugged/plugged/usb/wireless/full)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub charging_state: Option<String>,
    // "wifi" | "cellular" | "ethernet" | "vpn" | "other" | "none" (see Metrics::network_type)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub network_type: Option<String>,
    // Peak network speed in Mbps
    #[serde(skip_serializing_if = "Option::is_none")]
    pub network_speed_peak_mbps: Option<f32>,
    // Total MB downloaded in the last minute
    #[serde(skip_serializing_if = "Option::is_none")]
    pub network_used_last_minute_mb: Option<f32>,

    // JavaScript (V8) memory metrics (additional context)
    // Number of active scenes with JavaScript runtimes
    #[serde(skip_serializing_if = "Option::is_none")]
    pub js_scene_count: Option<i32>,
    // Average JS heap memory per scene in megabytes
    #[serde(skip_serializing_if = "Option::is_none")]
    pub average_jsheap_mb: Option<f32>,

    // Dynamic graphics system metrics
    // Whether dynamic graphics adjustment is enabled
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dynamic_graphics_enabled: Option<bool>,
    // Current state of the dynamic graphics system (Stabilizing/Monitoring/Adjusting)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dynamic_graphics_state: Option<String>,
    // Current graphic profile index (0=Very Low, 1=Low, 2=Medium, 3=High)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dynamic_graphics_profile: Option<i32>,
    // Frame time ratio (actual/target, <1 means headroom, >1 means struggling)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frame_time_ratio: Option<f32>,
    // Thermal state as interpreted by dynamic graphics (normal/high/critical)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dynamic_graphics_thermal_state: Option<String>,

    // Hardware benchmark result (from initial auto-detection)
    // GPU render time in milliseconds (lower is better)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub benchmark_gpu_score: Option<f32>,

    // Optimized asset usage counters
    #[serde(skip_serializing_if = "Option::is_none")]
    pub optimized_scene_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runtime_scene_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub optimized_wearable_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub runtime_wearable_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub optimized_scene_pct: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub optimized_wearable_pct: Option<f32>,

    // Player input: only the kind, never which key was pressed or where a finger was
    // Seconds since the latest input of any kind (absent until the first one)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seconds_since_last_input: Option<f32>,
    // Kinds of input used since the previous report
    pub input_touch: bool,
    pub input_joystick: bool,
    pub input_keyboard: bool,
    pub input_camera: bool,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventExplorerError {
    // Generic or Fatal.
    error_type: String,
    // Error description.
    error_message: String,
    // Error’s stack
    error_stack: String,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventExplorerSceneLoadTimes {
    // Unique hash for the scene.
    scene_hash: String,
    // Time to load in seconds.
    elapsed: f32,
    // Boolean flag indicating wether the scene loaded without errors.
    success: bool,
}

/// Loading-event grammar version. Bump when the field set below changes.
pub const LOADING_SCHEMA_VERSION: u32 = 1;

/// Loading-pipeline funnel + diagnostics (#1602 / #1640 / #2450), emitted as ONE Segment event
/// (`"Loading Event"`) discriminated by `event_type` and correlated across a whole load by
/// `loading_id`. A "load" is one loading-screen-bounded episode; every event of that load
/// (`started` → any `progress` pulses → `completed`, plus any `asset_failure`) shares its
/// `loading_id`, so the funnel reassembles in Segment by grouping on it. A `progress` pulse ships
/// every 10s while a slow/stuck load is in flight and carries the same accumulated snapshot as
/// `completed` (minus `dismissed_by`/`frames`), so a load abandoned before it completes — the user
/// quits, or the client is killed — still has a last-known state on record. Built by the pure
/// `LoadingFunnel` (`scene_runner/loading_funnel.rs`) and emitted from `DclSceneManager` via
/// `Metrics::queue_loading_event`. Every type-specific field is `Option` and only populated for
/// its `type`. Values are bucketed/rounded — no PII, no parcel coords, no URLs.
#[derive(Serialize, Clone, Default)]
pub struct SegmentEventLoading {
    /// Discriminator: "started" | "progress" | "completed" | "asset_failure" | "realm_change_failed".
    #[serde(rename = "type")]
    pub event_type: String,
    /// Correlation id for one complete load (episode). Shared by every event of that load.
    pub loading_id: u64,
    /// Schema/grammar version (LOADING_SCHEMA_VERSION).
    pub schema: u32,
    /// Coarse realm class: "world" | "genesis" | "other" | "unknown" (no URL/PII).
    ///
    /// The destination the navigation intended, taken at begin and repeated unchanged on
    /// `completed`, so both events of a load agree. `unknown` means the load began with no realm
    /// known and none had resolved by the time it ended — background `auto` episodes that live
    /// entirely inside a realm switch land here.
    pub realm_bucket: String,

    // --- type = "started" (context) ---
    /// Navigation entry point. "on_explorer_ready" is the one cold lobby -> world entry (pre-world);
    /// every other value happens with a world already running (in-world): "on_teleport", "on_world",
    /// "on_moveto" (walk-teleport), "on_goto_realm" / "on_changerealm" (chat commands), and "auto"
    /// (background parcel streaming). "-" == none. Also on `completed`/`progress` so a load can be
    /// filtered without joining: `auto` marks a background streaming episode
    /// (walking into a parcel, no loading screen), not a user-visible load.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub when: Option<String>,
    /// Whether the destination realm is a dcl world. Tracks `realm_bucket == "world"`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_world: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpu_count: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,

    // --- type = "completed" / "progress" (the funnel) ---
    // A `progress` pulse carries this whole block except `dismissed_by` and `frames`; `completed`
    // carries all of it. Grouped here because both are the accumulated-snapshot fields.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<i64>,
    /// How the load ended: "completion" | "wall_clock_timeout" | "error" | "superseded" |
    /// "cancelled". `wall_clock_timeout` == the screen was dismissed before the pipeline reached
    /// `done` — the infinite / abandoned-load signal.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dismissed_by: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_spawn_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub complete_ms: Option<i64>,
    /// When the parcel scene under the player reported ready. Best-effort: the loading session is
    /// dropped the instant it completes, so this milestone is missed on a fair share of loads and
    /// reads -1. Usable as evidence when set; not usable as a rate.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scene_rendered_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub about_end_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub discovery_ms: Option<i64>,
    /// Wall-clock ms the progress bar sat in the 25–30% plateau (the F-7 "looks frozen" signal).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time_in_25_30_band_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phase_breakdown: Option<LoadingPhaseBreakdown>,
    /// Resources still in flight **process-wide** when the load ended (downloads, avatars,
    /// wearables — not just this load's scenes; the counters are global and cumulative).
    ///
    /// Deliberately not "this load's missing assets": the loading session gates its own
    /// `Assets -> Ready` transition on every asset it tracks having loaded, so per-session
    /// accounting is zero by construction on any completed load. This is the process backlog, and
    /// `> 0` alongside `dismissed_by = "completion"` is the real signal — the loading screen went
    /// away while the client still owed content.
    ///
    /// TODO: attribute this per-load. It needs the ContentProvider to record *who* requested each
    /// resource (which scene / subsystem) instead of only the two global `fetch_add` counters;
    /// until then a load cannot separate its own outstanding content from the rest of the process,
    /// and this stays a whole-process reading.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub process_assets_pending_at_end: Option<i64>,
    /// Peak of the same process-wide backlog during the load. Same scope caveat.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub process_assets_pending_peak: Option<i64>,
    /// Asset-group failures the GLTF coordinator reported during this load. Per-load and honest,
    /// but note that throttled downloads hang rather than fail, so a stalled load reports 0 here.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assets_errored: Option<i64>,
    /// Mean download throughput across the load, in **megabytes/s** (not Mbit/s). This is the
    /// field to bucket on to segment slow-connection loads.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub network_avg_mb_s: Option<f64>,
    /// Best 1-second download throughput seen during the load, in **megabytes/s**.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub network_peak_mb_s: Option<f64>,
    /// Time with resources outstanding but ~nothing arriving: stalled fetches. Near 0 on a healthy
    /// load; grows with throttling. The client-side signal for downloads that hang instead of
    /// failing (no HTTP timeout), which is why they never show up in `assets_errored`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub network_stall_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frames: Option<i64>,

    // --- type = "asset_failure" | "realm_change_failed" ---
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<i64>,
}

impl SegmentEventLoading {
    /// Base event with the always-present fields set and every type-specific field left `None`.
    /// Callers fill the fields for their `event_type` via struct-update (`..base`).
    pub fn base(event_type: &str, loading_id: u64, realm_bucket: String) -> Self {
        Self {
            event_type: event_type.to_string(),
            loading_id,
            schema: LOADING_SCHEMA_VERSION,
            realm_bucket,
            ..Default::default()
        }
    }
}

/// Entry ms of each loading phase since load begin (-1 = phase never reached). Analysts diff
/// consecutive phases for per-phase duration.
#[derive(Serialize, Clone)]
pub struct LoadingPhaseBreakdown {
    pub metadata: i64,
    pub spawning: i64,
    pub assets: i64,
    pub ready: i64,
    pub floating_islands: i64,
    pub done: i64,
}

impl Default for LoadingPhaseBreakdown {
    fn default() -> Self {
        Self {
            metadata: -1,
            spawning: -1,
            assets: -1,
            ready: -1,
            floating_islands: -1,
            done: -1,
        }
    }
}

// TODO: maybe important what realm?
#[derive(Serialize, Clone)]
pub struct SegmentEventExplorerMoveToParcel {
    // Parcel where the user is coming from.
    pub old_parcel: String,
}

/// Device hardware, once per launch (#3033). Every unknown is an explicit `null` — never `""`
/// or `-1` — so a warehouse column can be typed and filtered on IS NULL.
#[derive(Serialize, Clone)]
pub struct SegmentEventSystemInfoReport {
    // Build.BRAND ("samsung") / "Apple"; null on desktop.
    pub device_brand: Option<String>,
    // Build.MODEL ("SM-A536B") / hw.machine ("iPhone14,5"); null on desktop.
    pub device_model: Option<String>,
    // "Android 14", "iOS 18.1", "macOS 15.6.1".
    pub os_version: Option<String>,
    // Build.SOC_MANUFACTURER ("Samsung", "Qualcomm") / "Apple"; null on desktop and Android < 12.
    pub soc_manufacturer: Option<String>,
    // The chipset id the device-support lookup keyed on (Build.SOC_MODEL, or the board/hardware
    // fallback on Android < 12), normalized exactly as sent to mobile-bff. Null off Android.
    pub soc_model: Option<String>,
    // CPU name as the OS reports it: brand string on desktop, primary ABI on Android, null on iOS.
    pub processor_type: Option<String>,
    // Logical cores.
    pub processor_count: Option<u32>,
    // Fastest core's max clock; Android only.
    pub processor_max_freq_mhz: Option<u32>,
    // GPU as the renderer sees it ("Mali-G68", "Adreno (TM) 610", "Apple A15 GPU").
    pub graphics_device_name: Option<String>,
    // "ARM", "Qualcomm", "Apple", "NVIDIA".
    pub graphics_device_vendor: Option<String>,
    // Graphics API + version in use ("Vulkan 1.1.128", "Metal 3.1", "OpenGL ES 3.2 ...").
    pub graphics_api_version: Option<String>,
    // Total RAM.
    pub system_memory_size_mb: Option<u32>,
    // Verdict of the launch-time device-support checks: "supported" | "below_minspec" |
    // "end_of_support" | "not_checked".
    pub device_support: String,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventChatMessageSent {
    // Length of the message sent.
    pub length: u32,
    // Whether it is Public or Private.
    pub channel: String,
    // Whether the message typed is a command or not (if applies).
    pub is_command: bool,
    // Whether the message is Private or not.
    pub is_private: bool,
    // ID of the Community the message was sent to. Otherwise NULL.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub community_id: Option<String>,
    // Whether the message contains a mention from another User (i.e. @XYZ).
    pub is_mention: bool,
    // If the user is not in world, this is the screen where the event is fired.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub screen_name: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventClickButton {
    // Text of the button clicked.
    pub button_text: String,
    // Screen Name where the user clicked the button.
    pub screen_name: String,
    // JSON with extra payload, in case we need to track additional metadata.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra_properties: Option<String>,
}

/// Emitted the moment `launchReviewFlow` is invoked (issue #2739) — NOT when the Play card is
/// shown, rated or dismissed. Play reports no outcome at all: over quota it renders nothing,
/// returns no error, and still calls the completion callback. So this event measures our own
/// decision to ask, and nothing about the user's answer; impact is read off the Play Console
/// store rating instead.
#[derive(Serialize, Clone)]
pub struct SegmentEventReviewPrompted {
    // Which of the 3 lifetime shots this was: 1, 2 or 3.
    pub shot_id: u32,
    // The trigger that actually fired this shot: friend_added | place_favorited |
    // wearable_claimed | place_upvoted.
    pub trigger_id: String,
}

/// LOGIN_STREAK_DAY_COUNTED (issue #3018): a day was credited to the 7-day login streak.
#[derive(Serialize, Clone)]
pub struct SegmentEventLoginStreakDayCounted {
    // Day just credited, 1..=7.
    pub day: u32,
    pub is_guest: bool,
}

/// LOGIN_STREAK_CLAIM (issue #3018): a D3 or D7 reward claim resolved.
#[derive(Serialize, Clone)]
pub struct SegmentEventLoginStreakClaim {
    // "d3" | "d7".
    pub reward: String,
    // "success" | "error".
    pub result: String,
    // Raw rewards-server error code (e.g. "campaign_disabled") when result is "error"; empty on
    // success. See RewardClaimer's own `code` field — never shown to the player, but needed here
    // to tell apart WHY a claim failed without reading device logs.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub error_code: String,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventScreenViewed {
    // Name of the screen viewed.
    pub screen_name: String,
    // JSON with extra payload, in case we need to track additional metadata.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra_properties: Option<String>,
}

/// Reports the StoreKit environment detected on iOS at startup. The environment
/// is fixed by how the binary was distributed (App Store download → production;
/// TestFlight / App Review build → sandbox) and the app cannot choose it, so
/// this is the ground truth for which In-App-Purchase backend the device will
/// hit. Emitted before any IAP flow exists, purely to validate in production
/// that real App Store installs report `production`. See `docs/iap-zone-submission/`.
// Single atomic event carrying BOTH readings of the StoreKit environment so they
// can never arrive asymmetrically: the synchronous receipt read and the
// authoritative `AppTransaction` value, plus how long the latter took and whether
// they agree. One payload = the two readings are always present together, which
// is the whole point (measure the resolve latency, confirm they coincide).
#[derive(Serialize, Clone)]
pub struct SegmentEventIosStoreKitEnvironment {
    // Authoritative environment from AppTransaction (falls back to the receipt
    // read on timeout/error): "production" | "sandbox" | "xcode" | "unknown".
    pub environment: String,
    // Synchronous receipt-URL read taken at startup, for comparison.
    pub environment_sync: String,
    // How `environment` was determined: "app_transaction" (authoritative) |
    // "app_transaction_unverified" | "receipt_fallback" (AppTransaction threw) |
    // "timeout" (AppTransaction didn't resolve within the hard cap).
    pub source: String,
    // Wall-clock milliseconds AppTransaction took to resolve (measured in Swift).
    pub resolve_ms: f64,
    // Milliseconds since app startup when the synchronous receipt read was taken.
    pub environment_sync_at_ms: i64,
    // Milliseconds since app startup when the authoritative environment was
    // confirmed and readable. The gap to environment_sync_at_ms is how long the
    // device went before the authoritative value was available.
    pub environment_at_ms: i64,
    // Whether the authoritative and synchronous readings agree.
    #[serde(rename = "match")]
    pub matched: bool,
    // The app's own backend environment at the time: "org" | "zone" | "today".
    // A mismatch (e.g. StoreKit "sandbox" while app "org") is exactly the
    // App-Review conflict we're characterising.
    pub app_environment: String,
    // StoreKit's AppStore.canMakePayments for this device.
    pub can_make_payments: bool,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventRequestFriend {
    // Wallet address of the user receiving the friend request.
    pub receiver_id: String,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventAcceptFriend {
    // Wallet address of the user whose friend request was accepted.
    pub receiver_id: String,
    // Server-side friendship ID (for metrics mapping).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub friendship_id: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventBlockUser {
    // Wallet address of the user being blocked.
    pub receiver_id: String,
    // Whether the blocked user was a friend at the time of blocking.
    pub is_friend: bool,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventUnfriend {
    // Wallet address of the user being unfriended.
    pub receiver_id: String,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventInstallAttribution {
    // Raw referrer string (e.g. "utm_source=youtube&utm_campaign=xyz")
    pub referrer: String,
    // Parsed UTM source
    #[serde(skip_serializing_if = "Option::is_none")]
    pub utm_source: Option<String>,
    // Parsed UTM medium
    #[serde(skip_serializing_if = "Option::is_none")]
    pub utm_medium: Option<String>,
    // Parsed UTM campaign
    #[serde(skip_serializing_if = "Option::is_none")]
    pub utm_campaign: Option<String>,
    // Parsed UTM content
    #[serde(skip_serializing_if = "Option::is_none")]
    pub utm_content: Option<String>,
    // Parsed UTM term
    #[serde(skip_serializing_if = "Option::is_none")]
    pub utm_term: Option<String>,
    // Seconds since epoch when the referrer click happened
    pub click_timestamp: i64,
    // Seconds since epoch when the install began
    pub install_timestamp: i64,
    // Whether the app was launched as a Google Play Instant app
    pub google_play_instant: bool,
    // Which mechanism reported (#2670): "ga4f_deferred_deeplink" | "play_install_referrer" |
    // "none". Does NOT say whether a campaign was found — `campaign_token` does, so counting
    // GA4F-attributed campaigns means this field plus a non-null token.
    pub attribution_source: String,
    // Campaign token, from whichever source carried one (GA4F first).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub campaign_token: Option<String>,
    // Raw GA4F deep link, when that is the source. Kept for debugging a token that did
    // not parse — the referrer field plays the same role for the other source.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deferred_deep_link: Option<String>,
    // Whether the Play referrer actually answered. When false the referrer-derived fields
    // above (referrer, utm_*, the timestamps, google_play_instant) are placeholders rather
    // than data — the source never resolved. Without this they are indistinguishable from a
    // referrer that genuinely reported empty values.
    pub referrer_settled: bool,
}

// Emitted once per attestation cycle attempt (FSM in attestation_service.gd).
// Robust to mid-cycle app kills: each attempt is fired-and-forget, so previous
// attempts survive even if the app dies before the cycle resolves.
//
// Multiple attempts share the same `cycle_id`. A cycle ends when one attempt
// returns outcome="success" OR the user re-launches the app (next launch
// starts a fresh cycle_id). Analysts compute:
//   - success rate    = cycles with any success attempt / distinct cycle_id
//   - retry distribution = count(attempts) per cycle_id
//   - abandonment     = cycle_id with no success and no recent attempt
//   - top failure     = group_by(failure_code) where outcome=failure
#[derive(Serialize, Clone)]
pub struct SegmentEventAttestationAttempt {
    // "ios" | "android"
    pub platform: String,
    // UUID v4, identical across attempts of the same cycle.
    pub cycle_id: String,
    // 1-based attempt counter within the cycle.
    pub attempt_number: u32,
    // What caused the cycle to start: "boot", "force_reattest", "on_demand".
    pub trigger: String,
    // The mobile-bff base URL this attempt actually hit (e.g.
    // "https://mobile-bff.decentraland.org"). Lets analysts segment by
    // backend — useful while staging deploys precede prod (.zone before .org)
    // and to spot leaks of non-prod URLs into release builds.
    pub bff_url: String,
    // "success" | "failure"
    pub outcome: String,
    // Which step failed: "challenge", "generate_key", "attest_key",
    // "play_integrity", "post_session", "plugin_missing", "unsupported".
    // None on success.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure_step: Option<String>,
    // Server-side code (e.g. ATTESTATION_IOS_BAD_ASSERTION) or "client_error"
    // for plugin/network failures. None on success.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure_code: Option<String>,
    // Total time spent on this attempt, including any plugin/HTTP latencies.
    pub attempt_duration_ms: u32,
    // Per-step durations. Each is only present if the step actually executed:
    // a failure at step 2 will populate step-1 timing and leave the rest null.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub challenge_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generate_key_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attest_key_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub play_integrity_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_session_ms: Option<u32>,
    // TTL of the issued session token (seconds). Only on success.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_ttl_s: Option<i64>,
}

// Emitted once at boot (after _ready loads the on-disk session, before any
// network calls). Measures the cache-hit ratio of the persisted session token.
#[derive(Serialize, Clone)]
pub struct SegmentEventAttestationSessionCacheLoaded {
    pub platform: String,
    // "hit"             — non-expired token loaded, no re-attest needed.
    // "miss_no_file"    — first launch (or post-uninstall).
    // "miss_expired"    — file present but expires_at within EXPIRY_MARGIN_SEC.
    // "miss_corrupted"  — file present but unreadable / unparseable.
    pub result: String,
    // Seconds remaining when result="hit". None for any miss.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remaining_s: Option<i64>,
}

// Emitted once per silent thirdweb guest-login attempt (see
// auth/thirdweb_guest.rs). One event per attempt — the dashboard computes:
//   - success rate    = count(outcome="success") / count(*)
//   - wallets created  = count(outcome="success" AND is_new_user=true)
//   - top failure     = group_by(failure_reason) where outcome="failure"
//   - service down     = a spike in failure_reason in ("http_5xx","timeout","network")
//
// This is the guest-flow analog of SegmentEventAttestationAttempt and, unlike
// AUTH_SUCCESS (a "Screen Viewed" whose login_type is a nested JSON string),
// exposes every dimension as a first-class property.
/// A push notification was tapped.
///
/// The only client-side measurement of push in v1. `Push Delivered` deliberately does not
/// exist: FCM invokes the messaging service with no Godot process alive, so there is nowhere
/// to emit from at delivery time. Reach is therefore read as `sent` (from the server's own
/// send log) against `Push Opened` here — the gap between them absorbs genuine non-delivery
/// (force-stopped or battery-restricted apps) together with plain "seen and ignored", and
/// cannot separate the two.
#[derive(Serialize, Clone)]
pub struct SegmentEventPushOpened {
    // `campaign_key` of the campaign that sent it — the join key back to push_campaigns.
    pub push_campaign_id: String,
    // Per-delivery id, so one campaign's opens can be attributed to individual sends.
    pub push_id: String,
    // "cold" when the tap launched the process, "warm" when the app was already running.
    // Worth splitting: a cold open pays the full startup cost before the deeplink resolves,
    // and that is where a deeplink that silently drops would show up.
    pub start_kind: String,
}

/// The app entered the foreground: a cold process launch or a return from background,
/// told apart by `start_kind`.
///
/// The OS kills the app without running any of our code, so the end of a session is not
/// observable — only "the last moment we know it was alive", which session_tracker.gd keeps
/// writing to disk while it runs. `seconds_since_last_seen` is measured against that mark.
///
/// No session threshold is applied here on purpose. Shipping "was it a new session?" as a
/// boolean would freeze the rule into every installed client and take a full release plus its
/// upgrade tail to change; the raw gap lets the warehouse pick — and revise — the cutoff.
#[derive(Serialize, Clone)]
pub struct SegmentEventAppOpened {
    // "cold" when this open started the process, "warm" when it came back from background.
    pub start_kind: String,
    // "push" | "deeplink" | "icon". A local reminder tap arrives as "deeplink": it launches
    // with the same `decentraland://` URI a shared link would, and nothing distinguishes them.
    pub trigger: String,
    // The session running the last time the app was seen alive. On a cold open that is the
    // previous process; on a warm one it is this same session. Empty on the first launch ever.
    pub prev_session_id: String,
    // Wall-clock seconds since that mark. Wall clock is the only clock that survives process
    // death, so it inherits the user's ability to move it: -1 means unknown — first launch, or
    // the clock went backwards between the two observations.
    pub seconds_since_last_seen: i64,
}

/// The iOS App Tracking Transparency prompt (#3183): `shown` when iOS is asked to display it,
/// then `allowed` or `denied` with the answer. The `att_status` attached at send time tells a
/// refusal from a prompt iOS never displayed, which answers `denied` with `not_determined`.
#[derive(Serialize, Clone)]
pub struct SegmentEventAttPrompt {
    // "shown" | "allowed" | "denied"
    pub result: String,
}

#[derive(Serialize, Clone)]
pub struct SegmentEventGuestWalletCreation {
    // "success" | "failure".
    pub outcome: String,
    // Whether thirdweb minted a NEW wallet for this session (true) or returned
    // the existing wallet for a returning device anchor (false). Only
    // meaningful on success; always false on failure.
    pub is_new_user: bool,
    // Failure bucket: "http_4xx" | "http_5xx" | "timeout" | "network" |
    // "bad_response" | "invalid_address" | "sign_message" | "ephemeral".
    // None on success.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure_reason: Option<String>,
    // Upstream HTTP status when the failure was an HTTP error. None otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub http_status: Option<u32>,
    // Wall-clock duration of the whole attempt, in milliseconds.
    pub duration_ms: u32,
}

// Outcome of one watched request. Opt-in: a call site passes a `context` and gets one
// event per call — this is not wired into the HTTP layer wholesale. "Request" is read
// broadly; the StoreKit purchase round-trip reports through here too. Feature-specific
// fields belong in `extra_properties`, like SegmentEventClickButton.
#[derive(Serialize, Clone)]
pub struct SegmentEventRequestResult {
    // What was attempted: "iap_quote" | "iap_verify" | "iap_purchase" | ... .
    pub context: String,
    // Normalised path, never a full URL: no wallet addresses, no ids.
    pub endpoint: String,
    // "GET" | "POST" | ... . "STOREKIT" for the native purchase round-trip.
    pub method: String,
    // False covers transport failure, non-2xx, unparseable body, and a business
    // refusal (HTTP 200 + ok:false) — the same outcome from the caller's side.
    pub ok: bool,
    // HTTP status when the caller could recover one. None for a non-HTTP call and for
    // any failure surfaced as a rejected promise, which is every non-2xx — those carry
    // the server's reason in `error` instead.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u32>,
    // Failure bucket or server code ("transport", "unparseable", "cap_exceeded", ...).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    // Wall-clock duration of the attempt in milliseconds.
    pub duration_ms: u32,
    // JSON with extra payload, in case we need to track additional metadata.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extra_properties: Option<String>,
}

// Pulse gave up on the session ("terminal": the server's reason ends it) or stayed down long
// enough to show the Disconnected modal ("outage"). Unknowns are explicit nulls, as in
// SystemInfoReport, so the warehouse columns stay typed.
#[derive(Serialize, Clone)]
pub struct SegmentEventPulseDisconnected {
    // "terminal" | "outage".
    pub trigger: String,
    // The server's reason for the last drop ("AuthFailed", "InputRateExceeded", ...).
    pub reason: Option<String>,
    // Where the last attempt failed: "handshake_rejected" | "handshake_timeout" | "sign" |
    // "transport".
    pub failed_step: Option<String>,
    // The server's rejection message or the local error, at most 200 characters.
    pub error: Option<String>,
    // Attempts that ended before connecting since Pulse was last up.
    pub failed_attempts: u32,
    // The connection state when it was reported ("dead", "awaiting_response", "down", ...).
    pub pulse_state: String,
    // "wifi" | "cellular" | ... ; null when the platform cannot tell (desktop).
    pub network_type: Option<String>,
}

// The "Connection lost" dialog: the HEAD to the realm's /about kept failing. "shown" each time
// the dialog opens, "restored" once the check recovers after it opened. Pulse and this dialog
// fail apart (UDP vs HTTP), so both report their state.
#[derive(Serialize, Clone)]
pub struct SegmentEventConnectionLost {
    // "shown" | "restored".
    pub trigger: String,
    // "wifi" | "cellular" | ... ; null when the platform cannot tell (desktop).
    pub network_type: Option<String>,
    // Connection health, 0 to 1 (the dialog opens below 0.25).
    pub health: f32,
    // Checks that failed in a row before this report.
    pub failed_checks: u32,
    // "timeout", or the request error of the last failed check, at most 200 characters.
    pub last_error: Option<String>,
    // How long the last check took, in ms.
    pub last_check_ms: u32,
    // Seconds since a check last succeeded; null when none did since the realm was set.
    pub seconds_since_ok: Option<f32>,
    // Host of the checked /about: the realm, or the peer before a realm is set.
    pub probe_host: String,
    // The player was in a world (false: lobby, Discover, backpack...).
    pub in_world: bool,
    // Pulse connection state at that moment ("established", "awaiting_response", "off"...).
    pub pulse_state: Option<String>,
    // Times the dialog opened since the connection was lost, counting this one.
    pub shown_count: u32,
    // RETRY presses since the connection was lost.
    pub retries: u32,
    // Seconds since the dialog first opened for this loss (0 on the first "shown").
    pub lost_seconds: f32,
}

pub fn build_segment_event_batch_item(
    user_id: String,
    common: &SegmentEventCommonExplorerFields,
    event_data: SegmentEvent,
    // Captured when the event was queued on the device (see Metrics::queue_event), NOT at
    // flush time — this is what gives per-event chronology instead of a batch collapsing to
    // one instant.
    created_at: DateTime<Utc>,
    // Stable per-event id generated at queue time. Reused verbatim across retries so Segment
    // can deduplicate re-sends.
    message_id: String,
    // Current marketing identifiers; only the events in `IdentifierSet::for_event` carry them.
    device_ids: Option<&DeviceIdentifiers>,
) -> SegmentMetricEventBody {
    let identifier_set = IdentifierSet::for_event(&event_data);
    let (event_name, event_properties, override_position) = match event_data {
        SegmentEvent::PerformanceMetrics(event) => (
            "Performance Metrics".to_string(),
            serde_json::to_value(*event).unwrap(),
            None,
        ),
        SegmentEvent::ExplorerError(event) => (
            "Explorer Error".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::ExplorerSceneLoadTimes(event) => (
            "Explorer Scene Load Times".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::ExplorerMoveToParcel(current_position, event) => (
            "Explorer Move To Parcel".to_string(),
            serde_json::to_value(event).unwrap(),
            Some(current_position),
        ),
        SegmentEvent::SystemInfoReport(event) => (
            "System Info Report".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::ChatMessageSent(event) => (
            "Chat Message Sent".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::ClickButton(event) => (
            "Click Button".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::SceneLocaleRequested(event) => (
            "Scene Locale Requested".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::ScreenViewed(event) => (
            "Screen Viewed".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::ReviewPrompted(event) => (
            "review_prompted".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::LoginStreakDayCounted(event) => (
            "LOGIN_STREAK_DAY_COUNTED".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::LoginStreakClaim(event) => (
            "LOGIN_STREAK_CLAIM".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::RequestFriend(event) => (
            "Friend Request".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::AcceptFriend(event) => (
            "Friend Accept".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::BlockUser(event) => (
            "Block User".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::Unfriend(event) => (
            "Unfriend".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::InstallAttribution(event) => (
            "Install Attribution".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::FirebaseInit(event) => (
            "Firebase Init".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::AttributionInit(event) => (
            "Attribution Init".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::AttestationAttempt(event) => (
            "Attestation Attempt".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::AttestationSessionCacheLoaded(event) => (
            "Attestation Session Cache Loaded".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::IosStoreKitEnvironment(event) => (
            "iOS StoreKit Environment".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::Loading(event) => (
            "Loading Event".to_string(),
            serde_json::to_value(*event).unwrap(),
            None,
        ),
        SegmentEvent::GuestWalletCreation(event) => (
            "Guest Wallet Creation".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::RequestResult(event) => (
            "Request Result".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::PulseDisconnected(event) => (
            "Pulse Disconnected".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::ConnectionLost(event) => (
            "Connection Lost".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::PushOpened(event) => (
            "Push Opened".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::AppOpened(event) => (
            "App Opened".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
        SegmentEvent::AttPrompt(event) => (
            "ATT Prompt".to_string(),
            serde_json::to_value(event).unwrap(),
            None,
        ),
    };

    let mut properties = serde_json::to_value(common).unwrap();
    // merge specific event properties with common properties
    for (k, v) in event_properties.as_object().unwrap().iter() {
        properties[k] = v.clone();
    }

    if let Some(position) = override_position {
        properties["position"] = serde_json::Value::String(position);
    }

    let mut context = None;
    if let (Some(set), Some(ids)) = (identifier_set, device_ids) {
        for (k, v) in ids.properties(set) {
            properties[k.as_str()] = v;
        }
        context = Some(ids.segment_context());
    }

    // ISO-8601 UTC with millisecond precision, e.g. "2026-07-02T13:38:08.243Z".
    let iso_ts = created_at.to_rfc3339_opts(SecondsFormat::Millis, true);

    // Custom, client-owned event time that no Segment clock-skew correction or warehouse
    // mapping can rewrite — the ground-truth chronology. Lives in `properties` next to
    // `renderer_version` so every event carries it, independent of the reserved `timestamp`.
    properties["client_timestamp"] = serde_json::Value::String(iso_ts.clone());

    SegmentMetricEventBody {
        r#type: "track".to_string(),
        event: event_name,
        user_id,
        message_id,
        timestamp: iso_ts,
        properties,
        context,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn common() -> SegmentEventCommonExplorerFields {
        SegmentEventCommonExplorerFields {
            dcl_eth_address: "0xabc".into(),
            dcl_is_guest: true,
            realm: "no-realm".into(),
            position: "no-position".into(),
            dcl_renderer_type: "dao-godot-Android".into(),
            session_id: "session".into(),
            renderer_version: "1.0.0".into(),
            utc_offset_minutes: -180,
        }
    }

    #[test]
    fn pulse_disconnected_sends_unknowns_as_null() {
        let event = SegmentEvent::PulseDisconnected(SegmentEventPulseDisconnected {
            trigger: "outage".into(),
            reason: None,
            failed_step: Some("handshake_timeout".into()),
            error: None,
            failed_attempts: 3,
            pulse_state: "awaiting_response".into(),
            network_type: None,
        });

        let body = build_segment_event_batch_item(
            "user".into(),
            &common(),
            event,
            Utc::now(),
            "message".into(),
            None,
        );
        let props = body.properties.as_object().unwrap();

        assert_eq!(body.event, "Pulse Disconnected");
        assert_eq!(props["trigger"], "outage");
        assert_eq!(props["failed_step"], "handshake_timeout");
        assert_eq!(props["failed_attempts"], 3);
        assert!(props["reason"].is_null());
        assert!(props["error"].is_null());
        assert!(props["network_type"].is_null());
    }

    #[test]
    fn connection_lost_sends_unknowns_as_null() {
        let event = SegmentEvent::ConnectionLost(SegmentEventConnectionLost {
            trigger: "shown".into(),
            network_type: Some("wifi".into()),
            health: 0.2,
            failed_checks: 4,
            last_error: None,
            last_check_ms: 3000,
            seconds_since_ok: None,
            probe_host: "realm-provider-ea.decentraland.org".into(),
            in_world: true,
            pulse_state: None,
            shown_count: 1,
            retries: 0,
            lost_seconds: 0.0,
        });

        let body = build_segment_event_batch_item(
            "user".into(),
            &common(),
            event,
            Utc::now(),
            "message".into(),
            None,
        );
        let props = body.properties.as_object().unwrap();

        assert_eq!(body.event, "Connection Lost");
        assert_eq!(props["trigger"], "shown");
        assert_eq!(props["network_type"], "wifi");
        assert_eq!(props["failed_checks"], 4);
        assert_eq!(props["in_world"], true);
        for key in ["last_error", "seconds_since_ok", "pulse_state"] {
            assert!(props[key].is_null(), "{key} must be an explicit null");
        }
    }

    // #3033: a warehouse column is only typed and IS NULL-filterable if every unknown lands as an
    // explicit null, so no field may be skipped or sent as "" / -1.
    #[test]
    fn system_info_report_sends_unknowns_as_null() {
        let event = SegmentEvent::SystemInfoReport(SegmentEventSystemInfoReport {
            device_brand: Some("samsung".into()),
            device_model: None,
            os_version: None,
            soc_manufacturer: None,
            soc_model: None,
            processor_type: None,
            processor_count: Some(8),
            processor_max_freq_mhz: None,
            graphics_device_name: None,
            graphics_device_vendor: None,
            graphics_api_version: None,
            system_memory_size_mb: None,
            device_support: "not_checked".into(),
        });

        let body = build_segment_event_batch_item(
            "user".into(),
            &common(),
            event,
            Utc::now(),
            "message".into(),
            None,
        );
        let props = body.properties.as_object().unwrap();

        assert_eq!(body.event, "System Info Report");
        assert_eq!(props["device_brand"], "samsung");
        assert_eq!(props["processor_count"], 8);
        assert_eq!(props["device_support"], "not_checked");
        for key in [
            "device_model",
            "os_version",
            "soc_manufacturer",
            "soc_model",
            "processor_type",
            "processor_max_freq_mhz",
            "graphics_device_name",
            "graphics_device_vendor",
            "graphics_api_version",
            "system_memory_size_mb",
        ] {
            assert!(props[key].is_null(), "{key} must be an explicit null");
        }
    }

    fn ios_ids(att_status: &str, idfa: Option<&str>) -> DeviceIdentifiers {
        DeviceIdentifiers::Ios {
            idfv: Some("IDFV".into()),
            idfa: idfa.map(Into::into),
            att_status: att_status.into(),
            tenjin_analytics_installation_id: Some("TENJIN".into()),
        }
    }

    fn android_ids(gaid: Option<&str>, limit_ad_tracking: bool) -> DeviceIdentifiers {
        DeviceIdentifiers::Android {
            gaid: gaid.map(Into::into),
            app_set_id: Some("APPSET".into()),
            limit_ad_tracking,
            tenjin_analytics_installation_id: None,
        }
    }

    fn app_opened() -> SegmentEvent {
        SegmentEvent::AppOpened(SegmentEventAppOpened {
            start_kind: "cold".into(),
            trigger: "icon".into(),
            prev_session_id: String::new(),
            seconds_since_last_seen: -1,
        })
    }

    fn batch_item(event: SegmentEvent, ids: Option<&DeviceIdentifiers>) -> SegmentMetricEventBody {
        build_segment_event_batch_item(
            "user".into(),
            &common(),
            event,
            Utc::now(),
            "message".into(),
            ids,
        )
    }

    // #3272: a withheld ad id reaches us as all zeros, which must never be stored as an id.
    #[test]
    fn all_zero_and_empty_ids_are_dropped() {
        assert_eq!(non_zero_id(Some(ZERO_ID.into())), None);
        assert_eq!(non_zero_id(Some(String::new())), None);
        assert_eq!(non_zero_id(None), None);
        assert_eq!(non_zero_id(Some("ABC".into())), Some("ABC".into()));
    }

    #[test]
    fn ios_app_opened_carries_the_ad_id_and_tracking_state() {
        let ids = ios_ids("authorized", Some("IDFA"));
        let body = batch_item(app_opened(), Some(&ids));
        let props = body.properties.as_object().unwrap();

        assert_eq!(props["idfa"], "IDFA");
        assert_eq!(props["att_status"], "authorized");
        assert_eq!(props["limit_ad_tracking"], false);
        for key in [
            "idfv",
            "gaid",
            "app_set_id",
            "tenjin_analytics_installation_id",
        ] {
            assert!(!props.contains_key(key), "{key} is not part of App Opened");
        }
        let context = body.context.unwrap();
        let device = &context["device"];
        assert_eq!(device["type"], "ios");
        assert_eq!(device["id"], "IDFV");
        assert_eq!(device["advertisingId"], "IDFA");
        assert_eq!(device["adTrackingEnabled"], true);
    }

    #[test]
    fn ios_without_tracking_sends_no_idfa() {
        let ids = ios_ids("denied", None);
        let body = batch_item(app_opened(), Some(&ids));
        let props = body.properties.as_object().unwrap();

        assert!(props["idfa"].is_null());
        assert_eq!(props["att_status"], "denied");
        assert_eq!(props["limit_ad_tracking"], true);
        let context = body.context.unwrap();
        let device = &context["device"];
        assert!(device.get("advertisingId").is_none());
        assert!(device.get("id").is_none(), "no IDFV in context without ATT");
        assert_eq!(device["adTrackingEnabled"], false);
    }

    #[test]
    fn system_info_report_carries_every_platform_id() {
        let event = SegmentEvent::SystemInfoReport(SegmentEventSystemInfoReport {
            device_brand: None,
            device_model: None,
            os_version: None,
            soc_manufacturer: None,
            soc_model: None,
            processor_type: None,
            processor_count: None,
            processor_max_freq_mhz: None,
            graphics_device_name: None,
            graphics_device_vendor: None,
            graphics_api_version: None,
            system_memory_size_mb: None,
            device_support: "not_checked".into(),
        });
        let ids = android_ids(Some("GAID"), false);
        let body = batch_item(event, Some(&ids));
        let props = body.properties.as_object().unwrap();

        assert_eq!(props["gaid"], "GAID");
        assert_eq!(props["app_set_id"], "APPSET");
        assert_eq!(props["limit_ad_tracking"], false);
        assert!(props["tenjin_analytics_installation_id"].is_null());
        for key in ["idfv", "idfa", "att_status"] {
            assert!(!props.contains_key(key), "{key} is iOS only");
        }
        let context = body.context.unwrap();
        let device = &context["device"];
        assert_eq!(device["advertisingId"], "GAID");
        assert!(
            device.get("id").is_none(),
            "App Set ID never goes in context"
        );
    }

    #[test]
    fn att_prompt_and_install_attribution_carry_their_subset() {
        let ios = ios_ids("authorized", Some("IDFA"));
        let att = SegmentEvent::AttPrompt(SegmentEventAttPrompt {
            result: "allowed".into(),
        });
        let body = batch_item(att, Some(&ios));
        let props = body.properties.as_object().unwrap();
        assert_eq!(body.event, "ATT Prompt");
        assert_eq!(props["idfv"], "IDFV");
        assert_eq!(props["idfa"], "IDFA");
        assert!(!props.contains_key("limit_ad_tracking"));

        let android = android_ids(None, true);
        let referrer = SegmentEvent::InstallAttribution(SegmentEventInstallAttribution {
            referrer: String::new(),
            utm_source: None,
            utm_medium: None,
            utm_campaign: None,
            utm_content: None,
            utm_term: None,
            click_timestamp: 0,
            install_timestamp: 0,
            google_play_instant: false,
            attribution_source: "none".into(),
            campaign_token: None,
            deferred_deep_link: None,
            referrer_settled: false,
        });
        let body = batch_item(referrer, Some(&android));
        let props = body.properties.as_object().unwrap();
        assert!(props["gaid"].is_null());
        assert_eq!(props["app_set_id"], "APPSET");
        assert!(!props.contains_key("limit_ad_tracking"));
    }

    #[test]
    fn other_events_and_desktop_carry_no_ids() {
        let ids = ios_ids("authorized", Some("IDFA"));
        let click = SegmentEvent::ClickButton(SegmentEventClickButton {
            button_text: "x".into(),
            screen_name: "y".into(),
            extra_properties: None,
        });
        let body = batch_item(click, Some(&ids));
        assert!(body.context.is_none());
        assert!(!body.properties.as_object().unwrap().contains_key("idfa"));

        let body = batch_item(app_opened(), None);
        assert!(body.context.is_none());
        assert!(!body
            .properties
            .as_object()
            .unwrap()
            .contains_key("att_status"));
    }

    #[test]
    fn device_identify_holds_every_id_as_traits() {
        let ids = ios_ids("authorized", Some("IDFA"));
        let body =
            build_segment_device_identify_body("user".into(), &ids, Utc::now(), "message".into());
        assert_eq!(body.r#type, "identify");
        assert_eq!(body.traits["idfv"], "IDFV");
        assert_eq!(body.traits["idfa"], "IDFA");
        assert_eq!(body.traits["att_status"], "authorized");
        assert_eq!(body.traits["limit_ad_tracking"], false);
        assert_eq!(body.traits["tenjin_analytics_installation_id"], "TENJIN");
        assert_eq!(body.context["device"]["advertisingId"], "IDFA");
    }
}
