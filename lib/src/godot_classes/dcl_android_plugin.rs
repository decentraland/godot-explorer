use godot::prelude::*;

use crate::godot_classes::dcl_ios_plugin::{DclMobileDeviceInfo, DclMobileMetrics};
use godot::classes::Image;

#[cfg(debug_assertions)]
use std::cell::Cell;
#[cfg(debug_assertions)]
use std::time::Instant;

#[cfg(debug_assertions)]
thread_local! {
    static JNI_TIME_US: Cell<u64> = const { Cell::new(0) };
    static JNI_CALL_COUNT: Cell<i32> = const { Cell::new(0) };
}

const SINGLETON_NAME: &str = "dcl-godot-android";

/// Static wrapper for the dcl-godot-android plugin that provides typed access to Android-specific functionality
#[derive(GodotClass)]
#[class(init, base=RefCounted)]
pub struct DclAndroidPlugin {
    _base: Base<RefCounted>,
}

#[godot_api]
impl DclAndroidPlugin {
    /// Try to get the dcl-godot-android singleton
    fn try_get_singleton() -> Option<Gd<Object>> {
        // get_singleton logs an engine error when it's missing (every iOS/desktop call).
        if !Self::is_available() {
            return None;
        }
        let singleton =
            godot::classes::Engine::singleton().get_singleton(&StringName::from(SINGLETON_NAME))?;
        Some(singleton.cast::<Object>())
    }

    /// Wrapper around singleton.call() that accumulates JNI timing in debug builds
    #[cfg(debug_assertions)]
    fn timed_jni_call(singleton: &mut Gd<Object>, method: &str, args: &[Variant]) -> Variant {
        let start = Instant::now();
        let result = singleton.call(method, args);
        let elapsed_us = start.elapsed().as_micros() as u64;
        JNI_TIME_US.with(|c| c.set(c.get() + elapsed_us));
        JNI_CALL_COUNT.with(|c| c.set(c.get() + 1));
        result
    }

    #[cfg(not(debug_assertions))]
    #[inline(always)]
    fn timed_jni_call(singleton: &mut Gd<Object>, method: &str, args: &[Variant]) -> Variant {
        singleton.call(method, args)
    }

    /// Returns accumulated JNI call time in milliseconds since last call, then resets.
    /// In release builds, always returns 0.0 with no overhead.
    #[func]
    pub fn take_jni_time_ms() -> f64 {
        #[cfg(debug_assertions)]
        {
            let us = JNI_TIME_US.with(|c| c.replace(0));
            us as f64 / 1000.0
        }
        #[cfg(not(debug_assertions))]
        {
            0.0
        }
    }

    /// Returns accumulated JNI call count since last call, then resets.
    /// In release builds, always returns 0 with no overhead.
    #[func]
    pub fn take_jni_call_count() -> i32 {
        #[cfg(debug_assertions)]
        {
            JNI_CALL_COUNT.with(|c| c.replace(0))
        }
        #[cfg(not(debug_assertions))]
        {
            0
        }
    }

    /// Check if the dcl-godot-android plugin is available (runtime check)
    #[func]
    pub fn is_available() -> bool {
        godot::classes::Engine::singleton().has_singleton(&StringName::from(SINGLETON_NAME))
    }

    /// Logging self-test for the **Kotlin/Android stack**: invokes the plugin's
    /// `testLogging`, which logs at every level via every Android form
    /// (`Log.v/d/i/w/e`, `println`, `System.err`). No-op on non-Android. Called
    /// from GDScript's `_run_logging_selftest()`.
    #[func]
    pub fn test_logging() -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        Self::timed_jni_call(&mut singleton, "testLogging", &[]);
        true
    }

    /// Show a Decentraland mobile toast notification
    #[func]
    pub fn show_decentraland_mobile_toast() -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        Self::timed_jni_call(&mut singleton, "showDecentralandMobileToast", &[]);
        true
    }

    /// Open a URL in the default browser
    #[func]
    pub fn open_url(url: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        Self::timed_jni_call(&mut singleton, "openUrl", &[url.to_variant()]);
        true
    }

    #[func]
    pub fn get_deeplink_args() -> VarDictionary {
        let mut no_dict = VarDictionary::new();
        let Some(mut singleton) = Self::try_get_singleton() else {
            no_dict.set("error", "No singleton returned");
            return no_dict;
        };

        no_dict.set("error", "No dict returned");
        let data = Self::timed_jni_call(&mut singleton, "getLaunchIntentData", &[]);
        data.try_to::<VarDictionary>().ok().unwrap_or(no_dict)
    }

    /// Open a URL in a custom tab (for social)
    #[func]
    pub fn open_custom_tab_url(url: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        Self::timed_jni_call(&mut singleton, "openCustomTabUrl", &[url.to_variant()]);
        true
    }

    /// Open a URL in a webview (for wallet connect)
    #[func]
    pub fn open_webview(url: GString, param: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        Self::timed_jni_call(
            &mut singleton,
            "openWebView",
            &[url.to_variant(), param.to_variant()],
        );
        true
    }

    /// Get static mobile device information (doesn't change during runtime) - internal use only
    pub(crate) fn get_mobile_device_info_internal() -> Option<DclMobileDeviceInfo> {
        let mut singleton = Self::try_get_singleton()?;
        let info = Self::timed_jni_call(&mut singleton, "getMobileDeviceInfo", &[]);
        let dict = info.try_to::<VarDictionary>().ok()?;
        Some(DclMobileDeviceInfo::from_dictionary(dict))
    }

    /// Get dynamic mobile metrics (changes during runtime) - internal use only
    #[cfg(feature = "use_memory_debugger")]
    pub(crate) fn get_mobile_metrics_internal() -> Option<DclMobileMetrics> {
        let mut singleton = Self::try_get_singleton()?;
        let metrics = Self::timed_jni_call(&mut singleton, "getMobileMetrics", &[]);
        let dict = metrics.try_to::<VarDictionary>().ok()?;
        Some(DclMobileMetrics::from_dictionary(dict))
    }

    /// Battery/thermal fields of `getMobileMetrics` without the PSS walk (`memory_usage` = -1).
    pub(crate) fn get_battery_metrics_internal() -> Option<DclMobileMetrics> {
        let mut singleton = Self::try_get_singleton()?;
        let metrics = Self::timed_jni_call(&mut singleton, "getThermalAndChargingState", &[]);
        let dict = metrics.try_to::<VarDictionary>().ok()?;
        Some(DclMobileMetrics::from_dictionary(dict))
    }

    /// Transport of the active network ("wifi", "cellular", "none", ...); empty if unknown.
    pub(crate) fn get_network_type() -> String {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return String::new();
        };
        Self::timed_jni_call(&mut singleton, "getNetworkType", &[])
            .try_to::<GString>()
            .map(|s| s.to_string())
            .unwrap_or_default()
    }

    /// Get thermal and charging state in a single, cheap JNI call
    /// (`getThermalAndChargingState`: battery sticky intent only — unlike
    /// `getMobileMetrics` it does NOT walk /proc/self/smaps for PSS, which
    /// cost ~100 ms on the main thread every 5 s when DynamicGraphics polled it).
    /// Returns (thermal_state, charging_state) with defaults if unavailable
    pub(crate) fn get_thermal_and_charging_state() -> (String, String) {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return (String::new(), "unknown".to_string());
        };
        let metrics = Self::timed_jni_call(&mut singleton, "getThermalAndChargingState", &[]);
        let Ok(dict) = metrics.try_to::<VarDictionary>() else {
            return (String::new(), "unknown".to_string());
        };
        let m = DclMobileMetrics::from_dictionary(dict);
        (m.device_thermal_state, m.charging_state)
    }

    /// Get total device RAM in megabytes
    /// Returns -1 if unavailable
    #[func]
    pub fn get_total_ram_mb() -> i32 {
        Self::get_mobile_device_info_internal()
            .map(|info| info.total_ram_mb)
            .unwrap_or(-1)
    }

    /// Chipset (SoC) model, e.g. "SM6125" (API 31+ only). Empty string if unavailable.
    #[func]
    pub fn get_soc_model() -> GString {
        Self::get_mobile_device_info_internal()
            .map(|info| GString::from(&info.soc_model))
            .unwrap_or_default()
    }

    /// `ro.board.platform` system property — a chipset-id fallback for API < 31 devices that
    /// have no Build.SOC_MODEL. Empty string if unavailable.
    #[func]
    pub fn get_board_platform() -> GString {
        Self::get_mobile_device_info_internal()
            .map(|info| GString::from(&info.board_platform))
            .unwrap_or_default()
    }

    /// Build.HARDWARE — a second chipset-id fallback, sometimes populated when both SOC_MODEL
    /// and board_platform are not. Empty string if unavailable.
    #[func]
    pub fn get_hardware() -> GString {
        Self::get_mobile_device_info_internal()
            .map(|info| GString::from(&info.hardware))
            .unwrap_or_default()
    }

    /// Add a calendar event with title, description, start time, end time, and location
    /// Times are in milliseconds since Unix epoch (Jan 1, 1970)
    /// Returns true if the calendar UI was shown successfully, false otherwise
    #[func]
    pub fn add_calendar_event(
        title: GString,
        description: GString,
        start_time_millis: i64,
        end_time_millis: i64,
        location: GString,
    ) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        let result = Self::timed_jni_call(
            &mut singleton,
            "addCalendarEvent",
            &[
                title.to_variant(),
                description.to_variant(),
                start_time_millis.to_variant(),
                end_time_millis.to_variant(),
                location.to_variant(),
            ],
        );
        result.try_to::<bool>().unwrap_or(false)
    }

    /// Share text using the system share sheet
    /// Returns true if the share dialog was shown successfully, false otherwise
    #[func]
    pub fn share_text(text: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        let result = Self::timed_jni_call(&mut singleton, "shareText", &[text.to_variant()]);
        result.try_to::<bool>().unwrap_or(false)
    }

    /// Returns the cached Firebase Analytics app instance id, or empty string if not yet
    /// available (the underlying SDK call is async and the result is cached after first fetch).
    #[func]
    pub fn get_firebase_app_instance_id() -> GString {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return GString::new();
        };
        let result = Self::timed_jni_call(&mut singleton, "getFirebaseAppInstanceId", &[]);
        result.try_to::<GString>().unwrap_or_default()
    }

    /// Connect a callable to the plugin's `firebase_app_instance_id_ready` signal. The signal is
    /// emitted once per launch with the resolved app instance id (empty string on failure). Returns
    /// false if the plugin singleton is not available.
    pub fn connect_firebase_app_instance_id_ready(callable: &Callable) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        singleton.connect("firebase_app_instance_id_ready", callable);
        true
    }

    /// Returns the cached FCM registration token, or an empty string when there is none.
    ///
    /// Reads the value the plugin persisted, so it is already populated on launches after the
    /// first: FCM can mint a token while no Godot process exists. An empty string means either
    /// "not resolved yet this launch" or "this device cannot receive push" (no Play Services);
    /// `fcm_token_ready` is what distinguishes the two, since it always fires exactly once.
    #[func]
    pub fn get_fcm_token() -> GString {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return GString::new();
        };
        let result = Self::timed_jni_call(&mut singleton, "getFcmToken", &[]);
        result.try_to::<GString>().unwrap_or_default()
    }

    /// Connect a callable to the plugin's `fcm_token_ready` signal, emitted once per launch with
    /// the resolved token (empty string on failure). Returns false if the plugin is unavailable.
    pub fn connect_fcm_token_ready(callable: &Callable) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        singleton.connect("fcm_token_ready", callable);
        true
    }

    /// Connect a callable to `fcm_token_refreshed`, emitted when FCM rotates the token while the
    /// app is running. Rare, but it invalidates the token already mapped server-side, so the new
    /// one has to be re-sent rather than waiting for the next launch.
    pub fn connect_fcm_token_refreshed(callable: &Callable) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        singleton.connect("fcm_token_refreshed", callable);
        true
    }

    /// Whether POST_NOTIFICATIONS is granted. Always true below Android 13, where the permission
    /// does not exist. Note this is the *app-level* permission: a user who left it granted but
    /// muted an individual channel in Android's settings still reads as granted here.
    #[func]
    pub fn has_notification_permission() -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        let result = Self::timed_jni_call(&mut singleton, "hasNotificationPermission", &[]);
        // `booleanize()`, not `try_to::<bool>()`: Godot's JNI bridge hands a Kotlin `Boolean`
        // back as an INT Variant (verified on device — the Variant prints as `1`), and
        // `try_to` is a strict conversion that fails on a type mismatch. With
        // `.unwrap_or(false)` behind it that failure is indistinguishable from a genuine
        // "not granted", which is exactly how this read silently reported every user as
        // having denied notifications.
        result.booleanize()
    }

    /// Set the canonical Firebase Analytics user id. Auto-attached to every Firebase event.
    /// Pass an empty string to clear it.
    /// Deprecated: superseded by Tenjin (`attribution.rs`); removed once Tenjin is validated.
    #[func]
    pub fn set_firebase_user_id(user_id: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        Self::timed_jni_call(&mut singleton, "setFirebaseUserId", &[user_id.to_variant()]);
        true
    }

    /// Set a Firebase Analytics user property. Auto-attached to every event fired afterward.
    /// Pass an empty string as the value to clear the property.
    /// Deprecated: superseded by Tenjin (`attribution.rs`); removed once Tenjin is validated.
    #[func]
    pub fn set_firebase_user_property(name: GString, value: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        Self::timed_jni_call(
            &mut singleton,
            "setFirebaseUserProperty",
            &[name.to_variant(), value.to_variant()],
        );
        true
    }

    /// Log a custom Firebase Analytics event. `params_json` should be a JSON object string with
    /// primitive values (string/number/boolean); pass "" for no parameters.
    /// Deprecated: superseded by Tenjin (`attribution.rs`); removed once Tenjin is validated.
    #[func]
    pub fn log_firebase_event(event_name: GString, params_json: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        let result = Self::timed_jni_call(
            &mut singleton,
            "logFirebaseEvent",
            &[event_name.to_variant(), params_json.to_variant()],
        );
        // The Kotlin `Boolean` arrives as an INT Variant (see has_notification_permission);
        // `try_to::<bool>()` always failed, so one-shot events never saved their flag.
        result.booleanize()
    }

    /// Starts the Tenjin SDK (idempotent) and sets the customer user id.
    #[func]
    pub fn tenjin_start(sdk_key: GString, user_id: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        let result = Self::timed_jni_call(
            &mut singleton,
            "tenjinStart",
            &[sdk_key.to_variant(), user_id.to_variant()],
        );
        result.booleanize()
    }

    /// Sends a Tenjin custom event. `value` 0 sends the event without a value.
    #[func]
    pub fn tenjin_event(name: GString, value: i32) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        let result = Self::timed_jni_call(
            &mut singleton,
            "tenjinEvent",
            &[name.to_variant(), value.to_variant()],
        );
        result.booleanize()
    }

    /// Tenjin attribution info. The first call starts the fetch and returns
    /// `{status: "pending"}`; later calls return the cached `ok` / `error` result.
    pub(crate) fn tenjin_get_attribution_internal() -> Option<VarDictionary> {
        let mut singleton = Self::try_get_singleton()?;
        let result = Self::timed_jni_call(&mut singleton, "tenjinGetAttribution", &[]);
        result.try_to::<VarDictionary>().ok()
    }

    /// Whether the plugin binary exposes `method`. `has_method` cannot answer this: the Java
    /// methods are not registered with ClassDB, so it is false for every one of them.
    fn has_java_method(singleton: &mut Gd<Object>, method: &str) -> bool {
        singleton
            .call("has_java_method", &[StringName::from(method).to_variant()])
            .booleanize()
    }

    /// Tenjin's per-install analytics id; `None` before Tenjin started or on an older plugin.
    pub(crate) fn tenjin_get_analytics_installation_id() -> Option<String> {
        let mut singleton = Self::try_get_singleton()?;
        if !Self::has_java_method(&mut singleton, "tenjinGetAnalyticsInstallationId") {
            return None;
        }
        let result = Self::timed_jni_call(&mut singleton, "tenjinGetAnalyticsInstallationId", &[]);
        let id = result.try_to::<GString>().ok()?.to_string();
        Some(id).filter(|v| !v.is_empty())
    }

    /// Google Advertising ID + App Set ID, read off the UI thread by the plugin:
    /// `{status: "pending"}` until the first read finishes, then
    /// `{status: "ok", gaid, limit_ad_tracking, app_set_id}` ("" for an unavailable id).
    /// `None` on an older plugin binary.
    pub(crate) fn get_advertising_ids_internal() -> Option<VarDictionary> {
        let mut singleton = Self::try_get_singleton()?;
        if !Self::has_java_method(&mut singleton, "getAdvertisingIds") {
            return None;
        }
        let result = Self::timed_jni_call(&mut singleton, "getAdvertisingIds", &[]);
        result.try_to::<VarDictionary>().ok()
    }

    /// Fetch install referrer data from Google Play.
    /// Returns a Dictionary with status, referrer (UTM params), timestamps, etc.
    /// The first call triggers the async fetch and returns {status: "pending"}.
    /// Subsequent calls return the cached result once available.
    pub(crate) fn get_install_referrer_internal() -> Option<VarDictionary> {
        let mut singleton = Self::try_get_singleton()?;
        let result = Self::timed_jni_call(&mut singleton, "getInstallReferrer", &[]);
        result.try_to::<VarDictionary>().ok()
    }

    /// Deferred deep link written by Google Analytics for Firebase, if any (issue #2670).
    /// Same shape as `get_install_referrer_internal`: the first call starts watching and
    /// returns `{status: "pending"}`, later calls return the cached result.
    pub(crate) fn get_deferred_deep_link_internal() -> Option<VarDictionary> {
        let mut singleton = Self::try_get_singleton()?;
        let result = Self::timed_jni_call(&mut singleton, "getDeferredDeepLink", &[]);
        result.try_to::<VarDictionary>().ok()
    }

    /// Share text with an image using the system share sheet
    /// image should be a Godot Image object
    /// Returns true if the share dialog was shown successfully, false otherwise
    #[func]
    pub fn share_text_with_image(text: GString, image: Gd<Image>) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };

        // Extract image data for Android
        let width = image.get_width();
        let height = image.get_height();

        // Convert image to RGBA8 format if needed
        let mut rgba_image = image.clone();
        if image.get_format() != godot::classes::image::Format::RGBA8 {
            rgba_image.convert(godot::classes::image::Format::RGBA8);
        }

        // Get the pixel data as a byte array
        let pixel_data = rgba_image.get_data();

        let result = Self::timed_jni_call(
            &mut singleton,
            "shareTextWithImage",
            &[
                text.to_variant(),
                width.to_variant(),
                height.to_variant(),
                pixel_data.to_variant(),
            ],
        );
        result.try_to::<bool>().unwrap_or(false)
    }
}
