use std::time::{Duration, Instant};

use godot::prelude::*;

use crate::godot_classes::{dcl_android_plugin::DclAndroidPlugin, dcl_ios_plugin::DclIosPlugin};

use super::{
    data_definition::{SegmentEvent, SegmentEventAttributionInit},
    install_attribution::{extract_token, get_string},
};

/// Tenjin SDK keys, one app per platform. Empty disables the integration on that platform.
const TENJIN_ANDROID_SDK_KEY: &str = "CZRCKUGYS3VFYXZXAFQGQYMFYXYUTRF7";
const TENJIN_IOS_SDK_KEY: &str = "JC9AK9YLPSUAZGSDMU1EY6UKZSYKEW8I";

/// Bound on waiting for `getAttributionInfo`: an organic install can stay pending, and the
/// campaign watcher in `campaigns.gd` waits on this.
const ATTRIBUTION_WAIT: Duration = Duration::from_secs(25);

/// Funnel steps in the SKAdNetwork conversion value, one bit each: the value is the steps
/// reached, so it never drops whatever order they come in.
#[derive(Clone, Copy)]
pub enum ConversionStep {
    EulaAccepted = 1,
    FirstMove = 2,
    FirstSocial = 4,
    D1Retained = 8,
}

/// Coarse value for the days 3–35 postbacks and low-volume campaigns: social or a next-day
/// return beats move.
fn coarse_value(fine: u8) -> &'static str {
    if fine & (ConversionStep::FirstSocial as u8 | ConversionStep::D1Retained as u8) != 0 {
        "high"
    } else if fine & ConversionStep::FirstMove as u8 != 0 {
        "medium"
    } else {
        "low"
    }
}

/// What the settled attribution gave the app.
pub struct AttributionResult {
    pub event: SegmentEvent,
    pub campaign_token: Option<String>,
}

/// Sends the funnel to Tenjin and reads back the install attribution. Safe to call on any
/// platform: without the plugin, or without a key, every method does nothing.
#[derive(Default)]
pub struct Attribution {
    started: bool,
    attribution_wanted: bool,
    deadline: Option<Instant>,
    conversion_value: u8,
}

impl Attribution {
    #[allow(clippy::const_is_empty)]
    fn sdk_key() -> Option<&'static str> {
        let key = if DclAndroidPlugin::is_available() {
            TENJIN_ANDROID_SDK_KEY
        } else if DclIosPlugin::is_available() {
            TENJIN_IOS_SDK_KEY
        } else {
            return None;
        };
        Some(key).filter(|k| !k.is_empty())
    }

    fn enabled() -> bool {
        Self::sdk_key().is_some()
    }

    /// Starts the SDK once the EULA is accepted. Runs every launch: the SDK counts sessions.
    pub fn start(&mut self, user_id: &str) {
        if self.started {
            return;
        }
        let Some(key) = Self::sdk_key() else {
            return;
        };
        let key = GString::from(key);
        let user_id = GString::from(user_id);
        let ok = if DclAndroidPlugin::is_available() {
            DclAndroidPlugin::tenjin_start(key, user_id)
        } else {
            DclIosPlugin::tenjin_start(key, user_id)
        };
        if !ok {
            tracing::warn!("[attribution] Tenjin failed to start");
            // Nothing will answer: settle with no campaign so the campaign watcher stops waiting.
            self.attribution_wanted = false;
            return;
        }
        self.started = true;
        if self.attribution_wanted {
            self.deadline = Some(Instant::now() + ATTRIBUTION_WAIT);
        }
    }

    /// Whether the event was handed to the SDK; the one-shot callers persist their flag on it.
    pub fn track_event(&self, name: &str) -> bool {
        if !self.started {
            return false;
        }
        let name = GString::from(name);
        if DclAndroidPlugin::is_available() {
            DclAndroidPlugin::tenjin_event(name, 0)
        } else {
            DclIosPlugin::tenjin_event(name, 0)
        }
    }

    /// Registers the install with SKAdNetwork (iOS), every launch and before the EULA too, with
    /// the steps it reached on earlier launches. Apple sends the install postback only for an
    /// install that updated its conversion value.
    pub fn register_conversion_value(&mut self, reached: impl IntoIterator<Item = ConversionStep>) {
        for step in reached {
            self.conversion_value |= step as u8;
        }
        self.send_conversion_value();
    }

    /// Raises the conversion value with a step reached this launch; a repeated step sends nothing.
    pub fn reach_conversion_step(&mut self, step: ConversionStep) {
        if self.conversion_value & step as u8 != 0 {
            return;
        }
        self.conversion_value |= step as u8;
        self.send_conversion_value();
    }

    fn send_conversion_value(&self) {
        if !DclIosPlugin::is_available() {
            return;
        }
        let fine = self.conversion_value;
        if !DclIosPlugin::skan_update_conversion_value(fine, coarse_value(fine)) {
            tracing::warn!("[attribution] SKAdNetwork conversion value {fine} not sent");
        }
    }

    /// Asks for the install attribution; GDScript asks every launch until it has settled once.
    /// Waits for `start` if the EULA is not accepted yet.
    pub fn request_attribution(&mut self) {
        if self.attribution_wanted || !Self::enabled() {
            return;
        }
        self.attribution_wanted = true;
        if self.started {
            self.deadline = Some(Instant::now() + ATTRIBUTION_WAIT);
        }
    }

    /// Whether the attribution is still unresolved, so waiters keep waiting.
    pub fn is_pending(&self) -> bool {
        self.attribution_wanted
    }

    /// Polls the SDK; returns the result once it settles, `None` while pending.
    pub fn poll(&mut self) -> Option<AttributionResult> {
        let deadline = self.deadline?;
        let info = if DclAndroidPlugin::is_available() {
            DclAndroidPlugin::tenjin_get_attribution_internal()
        } else {
            DclIosPlugin::tenjin_get_attribution_internal()
        }?;

        let status = get_string(&info, "status");
        if status == "pending" && Instant::now() < deadline {
            return None;
        }

        self.attribution_wanted = false;
        self.deadline = None;
        if status != "ok" {
            tracing::warn!("[attribution] Tenjin attribution unavailable (status='{status}')");
            return None;
        }

        let deferred_deeplink_url = get_string(&info, "deferred_deeplink_url");
        let campaign_token = extract_token(&deferred_deeplink_url);
        let non_empty = |key: &str| Some(get_string(&info, key)).filter(|v| !v.is_empty());
        let event = SegmentEvent::AttributionInit(SegmentEventAttributionInit {
            ad_network: non_empty("ad_network"),
            campaign_id: non_empty("campaign_id"),
            campaign_name: non_empty("campaign_name"),
            click_id: non_empty("click_id"),
            creative_name: non_empty("creative_name"),
            deferred_deeplink_url: Some(deferred_deeplink_url).filter(|v| !v.is_empty()),
            campaign_token: campaign_token.clone(),
        });
        Some(AttributionResult {
            event,
            campaign_token,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::coarse_value;

    #[test]
    fn coarse_value_follows_the_marketing_schema() {
        assert_eq!(coarse_value(0), "low");
        assert_eq!(coarse_value(1), "low");
        assert_eq!(coarse_value(3), "medium");
        assert_eq!(coarse_value(5), "high");
        assert_eq!(coarse_value(7), "high");
        assert_eq!(coarse_value(8), "high");
        assert_eq!(coarse_value(11), "high");
        assert_eq!(coarse_value(15), "high");
    }
}
