/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

use std::sync::RwLock;

/// Decentraland environment for URL transformation
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum DclEnvironment {
    /// Production environment (decentraland.org)
    #[default]
    Org,
    /// Staging environment (decentraland.zone)
    Zone,
    /// Development environment (decentraland.today)
    Today,
}

impl DclEnvironment {
    /// Returns the domain suffix for this environment
    pub fn suffix(&self) -> &'static str {
        match self {
            Self::Org => "org",
            Self::Zone => "zone",
            Self::Today => "today",
        }
    }

    /// Parse environment from string
    pub fn parse(s: &str) -> Option<Self> {
        match s.to_lowercase().as_str() {
            "org" => Some(Self::Org),
            "zone" => Some(Self::Zone),
            "today" => Some(Self::Today),
            _ => None,
        }
    }
}

/// Service groups for per-group environment overrides.
///
/// `Attestation` is a sub-group of mobile-bff used exclusively for the
/// /attest/* endpoints. The base host is identical to `MobileBff`
/// (mobile-bff.decentraland.{suffix}), but `dclenv=attestation::xxx,...`
/// lets QA point attestation traffic at a different env from the rest of
/// mobile-bff (places, destinations, etc.). The override is consumed only
/// by `attestation_service.gd` in dev builds — release builds resolve via
/// `MobileBff` and ignore the override (see `DclGlobal::is_dev()`).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ServiceGroup {
    Auth,
    Catalyst,
    Comms,
    Events,
    Places,
    MobileBff,
    Attestation,
    Notifications,
    CreditsServer,
    /// The player's own profile/identity catalyst. Normally the same host as
    /// `Catalyst`, but an explicit override (e.g. `profile::zone`) pins identity
    /// (profile, wearables, backpack, avatar) to a different env than the realm
    /// used for scenes — enables "scenes from org, identity from zone" testing.
    Profile,
    /// Marketplace web frontend. `marketplace::today` points it at the local
    /// dev server (`http://localhost:5173`) instead of
    /// `decentraland.<env>/marketplace` — used with the in-app dev relay on iOS.
    Marketplace,
    /// Intercom ticket proxy (bug reports). Its own group because it lives on a
    /// different host than mobile-bff (`intercom-proxy.decentraland.<env>`), so
    /// QA can point reports at zone while the rest of the app stays on org.
    IntercomProxy,
    /// Social service (friends, blocks and their real-time stream). Its own group so QA can
    /// test a social-service deployment on zone while the rest of the app stays on org
    /// (`social::zone,org`).
    Social,
}

impl ServiceGroup {
    pub const COUNT: usize = 13;

    pub fn index(self) -> usize {
        match self {
            Self::Auth => 0,
            Self::Catalyst => 1,
            Self::Comms => 2,
            Self::Events => 3,
            Self::Places => 4,
            Self::MobileBff => 5,
            Self::Attestation => 6,
            Self::Notifications => 7,
            Self::CreditsServer => 8,
            Self::Profile => 9,
            Self::Marketplace => 10,
            Self::IntercomProxy => 11,
            Self::Social => 12,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Auth => "auth",
            Self::Catalyst => "catalyst",
            Self::Comms => "comms",
            Self::Events => "events",
            Self::Places => "places",
            Self::MobileBff => "mobilebff",
            Self::Attestation => "attestation",
            Self::Notifications => "notifications",
            Self::CreditsServer => "creditsserver",
            Self::Profile => "profile",
            Self::Marketplace => "marketplace",
            Self::IntercomProxy => "intercomproxy",
            Self::Social => "social",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s.to_lowercase().as_str() {
            "auth" => Some(Self::Auth),
            "catalyst" => Some(Self::Catalyst),
            "comms" => Some(Self::Comms),
            "events" => Some(Self::Events),
            "places" => Some(Self::Places),
            "mobilebff" => Some(Self::MobileBff),
            "attestation" => Some(Self::Attestation),
            "notifications" => Some(Self::Notifications),
            "creditsserver" => Some(Self::CreditsServer),
            "profile" => Some(Self::Profile),
            "marketplace" => Some(Self::Marketplace),
            "intercomproxy" => Some(Self::IntercomProxy),
            "social" => Some(Self::Social),
            _ => None,
        }
    }

    const ALL: [Self; Self::COUNT] = [
        Self::Auth,
        Self::Catalyst,
        Self::Comms,
        Self::Events,
        Self::Places,
        Self::MobileBff,
        Self::Attestation,
        Self::Notifications,
        Self::CreditsServer,
        Self::Profile,
        Self::Marketplace,
        Self::IntercomProxy,
        Self::Social,
    ];
}

/// Per-group environment configuration.
///
/// Supports RUST_LOG-style format:
/// - `"zone"` → everything uses zone (backward compatible)
/// - `"auth::zone,org"` → default org, auth uses zone
/// - `"auth::zone,comms::today,org"` → default org, auth=zone, comms=today
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DclEnvConfig {
    pub default: DclEnvironment,
    overrides: [Option<DclEnvironment>; ServiceGroup::COUNT],
}

impl Default for DclEnvConfig {
    fn default() -> Self {
        Self {
            default: DclEnvironment::Org,
            overrides: [None; ServiceGroup::COUNT],
        }
    }
}

impl DclEnvConfig {
    /// Parse a dclenv string. Supports:
    /// - `"zone"` → uniform environment
    /// - `"auth::zone,org"` → default org, auth override zone
    /// - `"auth::zone,comms::today,org"` → default org, auth=zone, comms=today
    pub fn parse(s: &str) -> Option<Self> {
        let s = s.trim();
        if s.is_empty() {
            return None;
        }

        // Simple case: single environment name with no commas or colons
        if !s.contains(',') && !s.contains("::") {
            let env = DclEnvironment::parse(s)?;
            return Some(Self {
                default: env,
                overrides: [None; ServiceGroup::COUNT],
            });
        }

        let mut config = Self::default();
        let mut found_default = false;
        let mut overrides = [None; ServiceGroup::COUNT];

        for part in s.split(',') {
            let part = part.trim();
            if part.is_empty() {
                continue;
            }

            if let Some((group_str, env_str)) = part.split_once("::") {
                // group::env override
                let group = ServiceGroup::parse(group_str)?;
                let env = DclEnvironment::parse(env_str)?;
                overrides[group.index()] = Some(env);
            } else {
                // bare environment name = default
                if found_default {
                    return None; // multiple defaults
                }
                config.default = DclEnvironment::parse(part)?;
                found_default = true;
            }
        }

        // Must have a default if there are overrides
        if !found_default {
            return None;
        }

        config.overrides = overrides;
        Some(config)
    }

    /// Returns the resolved environment for a service group.
    pub fn env_for(&self, group: ServiceGroup) -> DclEnvironment {
        self.overrides[group.index()].unwrap_or(self.default)
    }

    /// Returns the domain suffix for a service group.
    pub fn suffix_for(&self, group: ServiceGroup) -> &'static str {
        self.env_for(group).suffix()
    }

    /// Returns true if a specific group has an explicit override.
    pub fn has_override(&self, group: ServiceGroup) -> bool {
        self.overrides[group.index()].is_some()
    }

    /// Returns true if there are no per-group overrides (uniform config).
    pub fn is_uniform(&self) -> bool {
        self.overrides.iter().all(|o| o.is_none())
    }

    /// Serialize back to the string representation.
    pub fn to_string_repr(&self) -> String {
        if self.is_uniform() {
            return self.default.suffix().to_string();
        }

        let mut parts = Vec::new();
        for group in ServiceGroup::ALL {
            if let Some(env) = self.overrides[group.index()] {
                parts.push(format!("{}::{}", group.as_str(), env.suffix()));
            }
        }
        parts.push(self.default.suffix().to_string());
        parts.join(",")
    }
}

static CURRENT_CONFIG: RwLock<DclEnvConfig> = RwLock::new(DclEnvConfig {
    default: DclEnvironment::Org,
    overrides: [None; ServiceGroup::COUNT],
});

/// Get the current environment config.
pub fn get_config() -> DclEnvConfig {
    CURRENT_CONFIG
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

/// Set the environment config. Can be called multiple times (e.g. hot deep link).
pub fn set_environment_config(config: DclEnvConfig) {
    tracing::info!("Environment config set to: {}", config.to_string_repr());
    *CURRENT_CONFIG.write().unwrap_or_else(|e| e.into_inner()) = config;
}

/// Get the current default environment (backward compat).
pub fn get_environment() -> DclEnvironment {
    get_config().default
}

/// Set the environment from a single DclEnvironment (backward compat).
pub fn set_environment(env: DclEnvironment) {
    set_environment_config(DclEnvConfig {
        default: env,
        overrides: [None; ServiceGroup::COUNT],
    });
}

/// Get the resolved environment for a service group.
pub fn env_for(group: ServiceGroup) -> DclEnvironment {
    get_config().env_for(group)
}

/// Get the domain suffix for a service group.
pub fn suffix_for(group: ServiceGroup) -> &'static str {
    get_config().suffix_for(group)
}

/// The dcl.dev deployment: one origin serving every service under a path.
pub const DCL_DEV_GATEWAY: &str = "https://dcl.dev";

/// The only origins a session may be aimed at, from the command line or a deeplink alike:
/// a gateway receives the sign-in and every signed request. These are the dcl-one
/// deployments and the Decentraland domains that deployment rolls out to.
pub const GATEWAY_ALLOWLIST: &[&str] = &[
    DCL_DEV_GATEWAY,
    "https://dcl2.dev",
    "https://dcl.live",
    "https://decentraland.org",
    "https://decentraland.zone",
];

#[cfg(not(test))]
mod selected_gateway {
    use std::sync::RwLock;

    static CURRENT: RwLock<Option<&'static str>> = RwLock::new(None);

    pub fn get() -> Option<&'static str> {
        *CURRENT.read().unwrap_or_else(|e| e.into_inner())
    }

    pub fn set(gateway: Option<&'static str>) {
        *CURRENT.write().unwrap_or_else(|e| e.into_inner()) = gateway;
    }
}

/// Per thread, so the tests running in parallel don't see the gateway one of them selects.
#[cfg(test)]
mod selected_gateway {
    use std::cell::Cell;

    thread_local! {
        static CURRENT: Cell<Option<&'static str>> = const { Cell::new(None) };
    }

    pub fn get() -> Option<&'static str> {
        CURRENT.get()
    }

    pub fn set(gateway: Option<&'static str>) {
        CURRENT.set(gateway);
    }
}

/// The allow-listed gateway origin `url` names, if any. The match is on the whole origin of
/// a url without credentials, path, query or fragment, so a lookalike host never passes.
pub fn allowed_gateway(url: &str) -> Option<&'static str> {
    let parsed = url::Url::parse(url.trim()).ok()?;
    let plain = parsed.username().is_empty()
        && parsed.password().is_none()
        && parsed.query().is_none()
        && parsed.fragment().is_none();
    let origin = parsed.as_str().trim_end_matches('/');
    GATEWAY_ALLOWLIST
        .iter()
        .copied()
        .find(|allowed| plain && *allowed == origin)
}

/// The gateway origin the services resolve against, when one was selected.
pub fn gateway() -> Option<&'static str> {
    selected_gateway::get()
}

/// Select the gateway from an origin `allowed_gateway` returned.
pub fn set_gateway(gateway: &'static str) {
    tracing::info!("Gateway set to: {gateway}");
    selected_gateway::set(Some(gateway));
}

/// Leaves no gateway selected when dropped: libtest can run the next test on the same thread.
#[cfg(test)]
pub(crate) struct GatewayReset;

#[cfg(test)]
impl Drop for GatewayReset {
    fn drop(&mut self) {
        selected_gateway::set(None);
    }
}

#[cfg(test)]
#[must_use]
pub(crate) fn select_gateway_for_test(gateway: &'static str) -> GatewayReset {
    set_gateway(gateway);
    GatewayReset
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_environment_suffix() {
        assert_eq!(DclEnvironment::Org.suffix(), "org");
        assert_eq!(DclEnvironment::Zone.suffix(), "zone");
        assert_eq!(DclEnvironment::Today.suffix(), "today");
    }

    #[test]
    fn test_environment_from_str() {
        assert_eq!(DclEnvironment::parse("org"), Some(DclEnvironment::Org));
        assert_eq!(DclEnvironment::parse("ORG"), Some(DclEnvironment::Org));
        assert_eq!(DclEnvironment::parse("zone"), Some(DclEnvironment::Zone));
        assert_eq!(DclEnvironment::parse("today"), Some(DclEnvironment::Today));
        assert_eq!(DclEnvironment::parse("invalid"), None);
    }

    #[test]
    fn test_service_group_parse() {
        assert_eq!(ServiceGroup::parse("auth"), Some(ServiceGroup::Auth));
        assert_eq!(
            ServiceGroup::parse("catalyst"),
            Some(ServiceGroup::Catalyst)
        );
        assert_eq!(ServiceGroup::parse("comms"), Some(ServiceGroup::Comms));
        assert_eq!(ServiceGroup::parse("events"), Some(ServiceGroup::Events));
        assert_eq!(ServiceGroup::parse("places"), Some(ServiceGroup::Places));
        assert_eq!(
            ServiceGroup::parse("mobilebff"),
            Some(ServiceGroup::MobileBff)
        );
        assert_eq!(
            ServiceGroup::parse("attestation"),
            Some(ServiceGroup::Attestation)
        );
        assert_eq!(
            ServiceGroup::parse("notifications"),
            Some(ServiceGroup::Notifications)
        );
        assert_eq!(ServiceGroup::parse("social"), Some(ServiceGroup::Social));
        assert_eq!(ServiceGroup::parse("invalid"), None);
        // case insensitive
        assert_eq!(ServiceGroup::parse("AUTH"), Some(ServiceGroup::Auth));
    }

    #[test]
    fn test_config_parse_simple() {
        let config = DclEnvConfig::parse("zone").unwrap();
        assert_eq!(config.default, DclEnvironment::Zone);
        assert!(config.is_uniform());
    }

    #[test]
    fn test_config_parse_with_overrides() {
        let config = DclEnvConfig::parse("auth::zone,org").unwrap();
        assert_eq!(config.default, DclEnvironment::Org);
        assert_eq!(config.env_for(ServiceGroup::Auth), DclEnvironment::Zone);
        assert_eq!(config.env_for(ServiceGroup::Comms), DclEnvironment::Org);
        assert!(!config.is_uniform());
    }

    #[test]
    fn test_config_parse_multiple_overrides() {
        let config = DclEnvConfig::parse("auth::zone,comms::today,org").unwrap();
        assert_eq!(config.default, DclEnvironment::Org);
        assert_eq!(config.env_for(ServiceGroup::Auth), DclEnvironment::Zone);
        assert_eq!(config.env_for(ServiceGroup::Comms), DclEnvironment::Today);
        assert_eq!(config.env_for(ServiceGroup::Catalyst), DclEnvironment::Org);
    }

    #[test]
    fn test_config_parse_invalid() {
        assert!(DclEnvConfig::parse("").is_none());
        assert!(DclEnvConfig::parse("invalid").is_none());
        assert!(DclEnvConfig::parse("auth::zone").is_none()); // no default
        assert!(DclEnvConfig::parse("org,zone").is_none()); // multiple defaults
        assert!(DclEnvConfig::parse("unknown::zone,org").is_none()); // unknown group
        assert!(DclEnvConfig::parse("auth::invalid,org").is_none()); // invalid env
    }

    #[test]
    fn test_config_to_string_repr_simple() {
        let config = DclEnvConfig::parse("zone").unwrap();
        assert_eq!(config.to_string_repr(), "zone");
    }

    #[test]
    fn test_config_to_string_repr_with_overrides() {
        let config = DclEnvConfig::parse("auth::zone,org").unwrap();
        assert_eq!(config.to_string_repr(), "auth::zone,org");
    }

    #[test]
    fn test_config_to_string_repr_roundtrip() {
        let inputs = [
            "org",
            "zone",
            "today",
            "auth::zone,org",
            "auth::zone,comms::today,org",
        ];
        for input in inputs {
            let config = DclEnvConfig::parse(input).unwrap();
            let repr = config.to_string_repr();
            let config2 = DclEnvConfig::parse(&repr).unwrap();
            assert_eq!(config, config2, "Roundtrip failed for: {}", input);
        }
    }

    #[test]
    fn test_config_has_override() {
        let config = DclEnvConfig::parse("auth::zone,org").unwrap();
        assert!(config.has_override(ServiceGroup::Auth));
        assert!(!config.has_override(ServiceGroup::Comms));
    }

    #[test]
    fn test_config_suffix_for() {
        let config = DclEnvConfig::parse("auth::zone,org").unwrap();
        assert_eq!(config.suffix_for(ServiceGroup::Auth), "zone");
        assert_eq!(config.suffix_for(ServiceGroup::Comms), "org");
    }

    #[test]
    fn test_allowed_gateway() {
        for accepted in [
            " https://dcl.dev/ ",
            "https://dcl.dev",
            "https://DCL.DEV:443/",
        ] {
            assert_eq!(
                allowed_gateway(accepted),
                Some(DCL_DEV_GATEWAY),
                "{accepted}"
            );
        }
        for origin in GATEWAY_ALLOWLIST {
            assert_eq!(allowed_gateway(&format!("{origin}/")), Some(*origin));
        }
        for rejected in [
            "",
            "dcl.dev",
            "ftp://dcl.dev",
            "http://dcl.dev",
            "https://dcl.dev:8443",
            "https://user@dcl.dev",
            "https://dcl.dev/?a=1",
            "https://dcl.dev/#top",
            "https://dcl.dev/path",
            "https://dcl.dev.example.com",
            "https://evil-dcl.dev",
            "https://sub.dcl.dev",
            "https://dcl.gg",
            "http://decentraland.org",
            "https://peer.decentraland.org",
            "https://decentraland.org.example.com",
            "https://decentraland.today",
            "http://localhost:8080",
        ] {
            assert_eq!(allowed_gateway(rejected), None, "{rejected}");
        }
    }

    #[test]
    fn test_config_social_override_leaves_comms_alone() {
        let config = DclEnvConfig::parse("social::zone,org").unwrap();
        assert_eq!(config.suffix_for(ServiceGroup::Social), "zone");
        assert_eq!(config.suffix_for(ServiceGroup::Comms), "org");
        assert_eq!(config.to_string_repr(), "social::zone,org");
    }
}
