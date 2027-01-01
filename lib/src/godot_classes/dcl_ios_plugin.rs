use godot::prelude::*;

use godot::classes::Image;

/// Mobile device static information (doesn't change during runtime) - internal Rust struct
#[derive(Debug, Clone)]
pub struct DclMobileDeviceInfo {
    pub device_brand: String,
    pub device_model: String,
    pub os_version: String,
    pub total_ram_mb: i32,
    /// Android-only chipset identification (see #2936 / #2935); always empty on iOS.
    pub soc_model: String,
    pub board_platform: String,
    pub hardware: String,
    /// Android-only, for the launch-time hardware report (#3033); empty / -1 on iOS.
    pub soc_manufacturer: String,
    pub processor_type: String,
    pub processor_max_freq_mhz: i32,
}

/// Mobile device dynamic metrics (changes during runtime) - internal Rust struct
#[derive(Debug, Clone)]
pub struct DclMobileMetrics {
    pub memory_usage: i32,
    pub device_temperature_celsius: f32,
    pub device_thermal_state: String,
    pub battery_percent: f32,
    pub charging_state: String,
}

impl DclMobileDeviceInfo {
    pub fn from_dictionary(dict: VarDictionary) -> Self {
        Self {
            device_brand: dict
                .get("device_brand")
                .and_then(|v| v.try_to::<GString>().ok())
                .map(|s| s.to_string())
                .unwrap_or_default(),
            device_model: dict
                .get("device_model")
                .and_then(|v| v.try_to::<GString>().ok())
                .map(|s| s.to_string())
                .unwrap_or_default(),
            os_version: dict
                .get("os_version")
                .and_then(|v| v.try_to::<GString>().ok())
                .map(|s| s.to_string())
                .unwrap_or_default(),
            total_ram_mb: dict
                .get("total_ram_mb")
                .and_then(|v| v.try_to::<i32>().ok())
                .unwrap_or(-1),
            soc_model: dict
                .get("soc_model")
                .and_then(|v| v.try_to::<GString>().ok())
                .map(|s| s.to_string())
                .unwrap_or_default(),
            board_platform: dict
                .get("board_platform")
                .and_then(|v| v.try_to::<GString>().ok())
                .map(|s| s.to_string())
                .unwrap_or_default(),
            hardware: dict
                .get("hardware")
                .and_then(|v| v.try_to::<GString>().ok())
                .map(|s| s.to_string())
                .unwrap_or_default(),
            soc_manufacturer: dict
                .get("soc_manufacturer")
                .and_then(|v| v.try_to::<GString>().ok())
                .map(|s| s.to_string())
                .unwrap_or_default(),
            processor_type: dict
                .get("processor_type")
                .and_then(|v| v.try_to::<GString>().ok())
                .map(|s| s.to_string())
                .unwrap_or_default(),
            processor_max_freq_mhz: dict
                .get("processor_max_freq_mhz")
                .and_then(|v| v.try_to::<i32>().ok())
                .unwrap_or(-1),
        }
    }
}

impl DclMobileMetrics {
    pub fn from_dictionary(dict: VarDictionary) -> Self {
        Self {
            memory_usage: dict
                .get("memory_usage")
                .and_then(|v| v.try_to::<i32>().ok())
                .unwrap_or(-1),
            device_temperature_celsius: dict
                .get("device_temperature_celsius")
                .and_then(|v| v.try_to::<f32>().ok())
                .unwrap_or(-1.0),
            device_thermal_state: dict
                .get("thermal_state")
                .and_then(|v| v.try_to::<GString>().ok())
                .map(|s| s.to_string())
                .unwrap_or_default(),
            battery_percent: dict
                .get("battery_percent")
                .and_then(|v| v.try_to::<f32>().ok())
                .unwrap_or(-1.0),
            charging_state: dict
                .get("charging_state")
                .and_then(|v| v.try_to::<GString>().ok())
                .map(|s| s.to_string())
                .unwrap_or_else(|| "unknown".to_string()),
        }
    }
}

/// Static wrapper for the DclGodotiOS plugin that provides typed access to iOS-specific functionality
#[derive(GodotClass)]
#[class(init, base=RefCounted)]
pub struct DclIosPlugin {
    _base: Base<RefCounted>,
}

#[godot_api]
impl DclIosPlugin {
    /// Try to get the DclGodotiOS singleton
    fn try_get_singleton() -> Option<Gd<Object>> {
        let singleton =
            godot::classes::Engine::singleton().get_singleton(&StringName::from("DclGodotiOS"))?;
        Some(singleton.cast::<Object>())
    }

    /// Get static mobile device information (doesn't change during runtime) - internal use only
    pub(crate) fn get_mobile_device_info_internal() -> Option<DclMobileDeviceInfo> {
        let mut singleton = Self::try_get_singleton()?;
        let info = singleton.call("get_mobile_device_info", &[]);
        let dict = info.try_to::<VarDictionary>().ok()?;
        Some(DclMobileDeviceInfo::from_dictionary(dict))
    }

    /// Get dynamic mobile metrics (changes during runtime) - internal use only
    pub(crate) fn get_mobile_metrics_internal() -> Option<DclMobileMetrics> {
        let mut singleton = Self::try_get_singleton()?;
        let metrics = singleton.call("get_mobile_metrics", &[]);
        let dict = metrics.try_to::<VarDictionary>().ok()?;
        Some(DclMobileMetrics::from_dictionary(dict))
    }

    /// Interface of the current network path ("wifi", "cellular", "none", ...); empty if unknown.
    pub(crate) fn get_network_type() -> String {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return String::new();
        };
        singleton
            .call("get_network_type", &[])
            .try_to::<GString>()
            .map(|s| s.to_string())
            .unwrap_or_default()
    }

    /// Open a URL in a webview
    #[func]
    pub fn open_webview_url(url: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        singleton.call("open_webview_url", &[url.to_variant()]);
        true
    }

    /// Open a URL for authentication (uses ASWebAuthenticationSession)
    #[func]
    pub fn open_auth_url(url: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        singleton.call("open_auth_url", &[url.to_variant()]);
        true
    }

    /// Open a URL for authentication using SFSafariViewController (for Apple Sign In)
    #[func]
    pub fn open_safari_auth_url(url: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        singleton.call("open_safari_auth_url", &[url.to_variant()]);
        true
    }

    /// Get deeplink arguments (URL received from deeplink)
    /// Returns a Dictionary with "data" key containing the deeplink URL, or empty if no deeplink
    #[func]
    pub fn get_deeplink_args() -> VarDictionary {
        let mut dict = VarDictionary::new();
        let Some(mut singleton) = Self::try_get_singleton() else {
            dict.set("error", "No singleton returned");
            return dict;
        };

        let url_variant = singleton.call("get_deeplink_url", &[]);
        let url = url_variant
            .try_to::<GString>()
            .ok()
            .unwrap_or_else(|| GString::from(""));

        // Return dictionary with "data" key to match Android API
        dict.set("data", url);
        dict
    }

    /// The APNs device token as lowercase hex, or "" when it has not resolved yet this launch
    /// or registration failed (simulator, no network). `apns_token_ready` tells the two apart:
    /// it fires exactly once per launch, with the token or with "".
    #[func]
    pub fn get_apns_token() -> GString {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return GString::new();
        };
        let result = singleton.call("get_apns_token", &[]);
        result.try_to::<GString>().unwrap_or_default()
    }

    /// Connect a callable to the plugin's `apns_token_ready` signal. Returns false if the
    /// plugin is unavailable.
    pub fn connect_apns_token_ready(callable: &Callable) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        singleton.connect("apns_token_ready", callable);
        true
    }

    /// Whether alerts are authorized (UNAuthorizationStatusAuthorized). Provisional and
    /// not-yet-asked both read false, same as a refusal.
    #[func]
    pub fn has_notification_permission() -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        let result = singleton.call("has_notification_permission", &[]);
        result.booleanize()
    }

    /// Starts the Tenjin SDK (idempotent) and sets the customer user id.
    #[func]
    pub fn tenjin_start(sdk_key: GString, user_id: GString) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        singleton
            .call(
                "tenjin_start",
                &[sdk_key.to_variant(), user_id.to_variant()],
            )
            .booleanize()
    }

    /// Sends a Tenjin custom event. `value` 0 sends the event without a value.
    #[func]
    pub fn tenjin_event(name: GString, value: i32) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        singleton
            .call("tenjin_event", &[name.to_variant(), value.to_variant()])
            .booleanize()
    }

    /// Tenjin attribution info. The first call starts the fetch and returns
    /// `{status: "pending"}`; later calls return the cached `ok` / `error` result.
    pub(crate) fn tenjin_get_attribution_internal() -> Option<VarDictionary> {
        let mut singleton = Self::try_get_singleton()?;
        singleton
            .call("tenjin_get_attribution", &[])
            .try_to::<VarDictionary>()
            .ok()
    }

    /// Calls a no-argument string getter, `None` when the plugin binary predates it or the
    /// value is empty.
    fn call_non_empty_string(method: &str) -> Option<String> {
        let mut singleton = Self::try_get_singleton()?;
        if !singleton.has_method(method) {
            return None;
        }
        let value = singleton.call(method, &[]).try_to::<GString>().ok()?;
        Some(value.to_string()).filter(|v| !v.is_empty())
    }

    /// Tenjin's per-install analytics id; `None` before Tenjin started.
    pub(crate) fn tenjin_get_analytics_installation_id() -> Option<String> {
        Self::call_non_empty_string("tenjin_get_analytics_installation_id")
    }

    /// SKAdNetwork conversion value (`coarse`: "low" | "medium" | "high"); through Tenjin once
    /// it started, straight to SKAdNetwork before that.
    pub(crate) fn skan_update_conversion_value(fine: u8, coarse: &str) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        singleton
            .call(
                "skan_update_conversion_value",
                &[i32::from(fine).to_variant(), coarse.to_variant()],
            )
            .booleanize()
    }

    /// App Tracking Transparency status: "authorized" | "denied" | "restricted" |
    /// "not_determined". `None` when the plugin binary has no ATT support.
    pub(crate) fn get_tracking_authorization_status() -> Option<String> {
        Self::call_non_empty_string("get_tracking_authorization_status")
    }

    /// IDFA; `None` unless ATT is authorized (the plugin also drops an all-zero id).
    pub(crate) fn get_advertising_id() -> Option<String> {
        Self::call_non_empty_string("get_advertising_id")
    }

    /// IDFV.
    pub(crate) fn get_vendor_id() -> Option<String> {
        Self::call_non_empty_string("get_vendor_id")
    }

    /// Check if the iOS plugin is available
    #[func]
    pub fn is_available() -> bool {
        #[cfg(target_os = "ios")]
        {
            true
        }
        #[cfg(not(target_os = "ios"))]
        {
            false
        }
    }

    /// Get thermal and charging state in a single platform call
    /// Returns (thermal_state, charging_state) with defaults if unavailable
    pub(crate) fn get_thermal_and_charging_state() -> (String, String) {
        match Self::get_mobile_metrics_internal() {
            Some(m) => (m.device_thermal_state, m.charging_state),
            None => (String::new(), "unknown".to_string()),
        }
    }

    /// Get total device RAM in megabytes
    /// Returns -1 if unavailable
    #[func]
    pub fn get_total_ram_mb() -> i32 {
        Self::get_mobile_device_info_internal()
            .map(|info| info.total_ram_mb)
            .unwrap_or(-1)
    }

    /// Check if this iPhone is below minimum spec (iPhone 13 / SE 3rd gen 2022).
    /// Returns true for iPhones with hw.machine major identifier <= 13 (iPhone 12 and below).
    /// Returns false for non-iOS, non-iPhone devices (iPad/iPod), or unrecognized formats.
    /// Unknown/future models pass through as non-low-spec.
    #[func]
    pub fn is_low_spec_iphone() -> bool {
        let Some(info) = Self::get_mobile_device_info_internal() else {
            return false;
        };

        let model = &info.device_model;

        // Only flag iPhones — iPads, iPods, simulators pass through
        let Some(rest) = model.strip_prefix("iPhone") else {
            return false;
        };

        // Parse major number from "XX,Y" format
        let Some(major_str) = rest.split(',').next() else {
            return false;
        };

        let Ok(major) = major_str.parse::<u32>() else {
            return false;
        };

        // Major <= 13 means iPhone 12 or below
        // Major >= 14 means iPhone 13 / SE 3rd gen or newer
        major <= 13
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
        let result = singleton.call(
            "add_calendar_event",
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
        let result = singleton.call("share_text", &[text.to_variant()]);
        result.try_to::<bool>().unwrap_or(false)
    }

    /// Share text with an image using the system share sheet
    /// image should be a Godot Image object
    /// Returns true if the share dialog was shown successfully, false otherwise
    #[func]
    pub fn share_text_with_image(text: GString, image: Gd<Image>) -> bool {
        let Some(mut singleton) = Self::try_get_singleton() else {
            return false;
        };
        let result = singleton.call(
            "share_text_with_image",
            &[text.to_variant(), image.to_variant()],
        );
        result.try_to::<bool>().unwrap_or(false)
    }
}
