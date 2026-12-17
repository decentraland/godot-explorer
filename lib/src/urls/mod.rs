//! Centralized URL management for Decentraland services.
//!
//! URLs are automatically transformed based on the current environment (org, zone, today).
//! Per-service-group overrides allow fine-grained control via the dclenv parameter.
//!
//! A selected gateway (`--gateway`, `env::gateway()`) takes precedence over the environment for
//! every service that deployment serves; the rest keep resolving by environment.

use crate::env::{self, DclEnvironment, ServiceGroup};

/// Domain suffix for a service group (respects per-group overrides).
fn suffix(group: ServiceGroup) -> &'static str {
    env::suffix_for(group)
}

/// Resolved environment for a service group.
fn resolved_env(group: ServiceGroup) -> DclEnvironment {
    env::env_for(group)
}

/// Domain suffix for the default environment (ungrouped URLs).
fn default_suffix() -> &'static str {
    env::get_environment().suffix()
}

/// The selected gateway origin, if any.
fn gateway() -> Option<String> {
    #[cfg(test)]
    if let Some(gateway) = tests::GATEWAY.with(|g| g.borrow().clone()) {
        return Some(gateway);
    }
    env::gateway()
}

/// `path` on the selected gateway, which mounts each service under a path of one origin
/// (dcl-one `infra/gateway`).
fn via_gateway(path: &str) -> Option<String> {
    gateway().map(|gateway| format!("{gateway}{path}"))
}

// Auth
pub fn auth_frontend() -> String {
    if let Some(url) = via_gateway("/auth/requests") {
        return url;
    }
    if resolved_env(ServiceGroup::Auth) == DclEnvironment::Today {
        "http://localhost:5173/auth/requests".to_string()
    } else {
        format!(
            "https://decentraland.{}/auth/requests",
            suffix(ServiceGroup::Auth)
        )
    }
}
pub fn auth_mobile_frontend() -> String {
    if let Some(url) = via_gateway("/auth/mobile") {
        return url;
    }
    if resolved_env(ServiceGroup::Auth) == DclEnvironment::Today {
        "http://localhost:5173/auth/mobile".to_string()
    } else {
        format!(
            "https://decentraland.{}/auth/mobile",
            suffix(ServiceGroup::Auth)
        )
    }
}
pub fn auth_api_base() -> String {
    if let Some(url) = via_gateway("/auth-api") {
        return url;
    }
    if resolved_env(ServiceGroup::Auth) == DclEnvironment::Today {
        "https://auth-api.decentraland.zone".to_string()
    } else {
        format!(
            "https://auth-api.decentraland.{}",
            suffix(ServiceGroup::Auth)
        )
    }
}
pub fn auth_api_requests() -> String {
    if let Some(url) = via_gateway("/auth-api/requests") {
        return url;
    }
    if resolved_env(ServiceGroup::Auth) == DclEnvironment::Today {
        "https://auth-api.decentraland.zone/requests".to_string()
    } else {
        format!(
            "https://auth-api.decentraland.{}/requests",
            suffix(ServiceGroup::Auth)
        )
    }
}

// Asset Bundle Registry
pub fn asset_bundle_registry_profiles() -> String {
    if let Some(url) = via_gateway("/asset-bundle-registry/profiles") {
        return url;
    }
    format!(
        "https://asset-bundle-registry.decentraland.{}/profiles",
        suffix(ServiceGroup::Catalyst)
    )
}

// Catalyst
pub fn main_realm() -> String {
    if let Some(gateway) = gateway() {
        return gateway;
    }
    format!(
        "https://realm-provider-ea.decentraland.{}/main",
        suffix(ServiceGroup::Catalyst)
    )
}
pub fn worlds_content_server() -> String {
    if let Some(url) = via_gateway("/worlds-content-server/world/") {
        return url;
    }
    format!(
        "https://worlds-content-server.decentraland.{}/world/",
        suffix(ServiceGroup::Catalyst)
    )
}

// Peer: org uses peer.decentraland.org, zone uses peer.decentraland.zone,
// today uses peer-testing.decentraland.org (internal dev catalyst).
fn peer_base_for(env: DclEnvironment) -> String {
    match env {
        DclEnvironment::Org => "https://peer.decentraland.org".to_string(),
        DclEnvironment::Zone => "https://peer.decentraland.zone".to_string(),
        DclEnvironment::Today => "https://peer-testing.decentraland.org".to_string(),
    }
}
pub fn peer_base() -> String {
    if let Some(gateway) = gateway() {
        return gateway;
    }
    peer_base_for(resolved_env(ServiceGroup::Catalyst))
}
pub fn peer_content() -> String {
    format!("{}/content/", peer_base())
}
pub fn peer_lambdas() -> String {
    format!("{}/lambdas/", peer_base())
}

// Identity decoupling ("Option D" testing). When `ServiceGroup::Profile` is
// explicitly overridden (e.g. `dclenv=catalyst::org,profile::zone,zone`), the
// player's own profile/identity catalyst is pinned to that env regardless of the
// connected realm — so scenes load from one env while the avatar, wearables,
// backpack and profile resolve from another. Returns `None` when no profile
// override is set, preserving the normal realm-bound behavior. Consumed by
// `DclRealm`'s profile/lambda URL accessors so every caller is covered centrally.
fn identity_env() -> Option<DclEnvironment> {
    let config = env::get_config();
    if config.has_override(ServiceGroup::Profile) {
        Some(config.env_for(ServiceGroup::Profile))
    } else {
        None
    }
}
pub fn identity_lambdas() -> Option<String> {
    identity_env().map(|e| format!("{}/lambdas/", peer_base_for(e)))
}
pub fn identity_content() -> Option<String> {
    identity_env().map(|e| format!("{}/content/", peer_base_for(e)))
}

// Comms
/// Pulse (ENet avatar-state relay) host — no scheme/port; the game port is
/// `comms::consts::PULSE_SERVER_PORT` (UDP 7777). Pulse follows the `comms`
/// service group (it is part of the comms stack): `dclenv=zone` or
/// `dclenv=comms::zone,org` both point it at the zone deployment. Pulse only
/// has org + zone deployments (Unity: `pulse-server.decentraland.{ENV}`), so
/// Today maps to zone.
#[cfg(feature = "use_pulse")]
pub fn pulse_server() -> String {
    // The relay dcl.dev pairs with is the deployment's own, not an environment's.
    if gateway().as_deref() == Some(env::DCL_DEV_GATEWAY) {
        return "dcl-one-poc-rt.decentraland.zone".to_string();
    }
    let suffix = match resolved_env(ServiceGroup::Comms) {
        DclEnvironment::Org => "org",
        _ => "zone",
    };
    format!("pulse-server.decentraland.{suffix}")
}
pub fn comms_gatekeeper() -> String {
    if let Some(url) = via_gateway("/comms-gatekeeper/get-scene-adapter") {
        return url;
    }
    format!(
        "https://comms-gatekeeper.decentraland.{}/get-scene-adapter",
        suffix(ServiceGroup::Comms)
    )
}
pub fn comms_gatekeeper_local() -> String {
    if let Some(url) = via_gateway("/comms-gatekeeper/get-scene-adapter") {
        return url;
    }
    format!(
        "https://comms-gatekeeper-local.decentraland.{}/get-scene-adapter",
        suffix(ServiceGroup::Comms)
    )
}
/// `--social-api-url` / `--social-stream-url` overrides, set once by the CLI parse at boot.
/// They point the social client at another deployment, e.g. a social-service running on a
/// laptop in the same network as the phone.
static SOCIAL_API_URL_OVERRIDE: std::sync::RwLock<String> = std::sync::RwLock::new(String::new());
static SOCIAL_STREAM_URL_OVERRIDE: std::sync::RwLock<String> =
    std::sync::RwLock::new(String::new());

pub fn set_social_url_overrides(api_url: &str, stream_url: &str) {
    if let Ok(mut w) = SOCIAL_API_URL_OVERRIDE.write() {
        *w = api_url.to_string();
    }
    if let Ok(mut w) = SOCIAL_STREAM_URL_OVERRIDE.write() {
        *w = stream_url.to_string();
    }
}

fn url_override(value: &std::sync::RwLock<String>) -> Option<String> {
    value
        .read()
        .ok()
        .map(|v| v.clone())
        .filter(|v| !v.is_empty())
}

/// Social service HTTP API (friends, blocks).
pub fn social_api() -> String {
    url_override(&SOCIAL_API_URL_OVERRIDE)
        .or_else(|| via_gateway("/social-api"))
        .unwrap_or_else(|| {
            format!(
                "https://social-api.decentraland.{}",
                suffix(ServiceGroup::Social)
            )
        })
}
/// Social service real-time updates (WebSocket).
pub fn social_service_stream() -> String {
    url_override(&SOCIAL_STREAM_URL_OVERRIDE)
        // http(s)://origin → ws(s)://origin
        .or_else(|| via_gateway("/social-rpc/v1/stream").map(|url| url.replacen("http", "ws", 1)))
        .unwrap_or_else(|| {
            format!(
                "wss://rpc-social-service-ea.decentraland.{}/v1/stream",
                suffix(ServiceGroup::Social)
            )
        })
}
pub fn archipelago_stats() -> String {
    if let Some(url) = via_gateway("/archipelago-ea-stats") {
        return url;
    }
    format!(
        "https://archipelago-ea-stats.decentraland.{}",
        suffix(ServiceGroup::Comms)
    )
}

// Web3 (ungrouped — uses default)
pub fn ethereum_rpc() -> String {
    format!("https://rpc.decentraland.{}/mainnet", default_suffix())
}
pub fn ethereum_rpc_with_project(project: &str) -> String {
    format!("{}?project={}", ethereum_rpc(), project)
}

// Places (hardcoded to org unless explicitly overridden)
pub fn places_api() -> String {
    if let Some(url) = via_gateway("/places/api") {
        return url;
    }
    let config = env::get_config();
    if config.has_override(ServiceGroup::Places) {
        format!(
            "https://places.decentraland.{}/api",
            config.suffix_for(ServiceGroup::Places)
        )
    } else {
        "https://places.decentraland.org/api".to_string()
    }
}

// Events
pub fn events_api() -> String {
    if let Some(url) = via_gateway("/events/api/events") {
        return url;
    }
    format!(
        "https://events.decentraland.{}/api/events",
        suffix(ServiceGroup::Events)
    )
}
pub fn jump_events() -> String {
    if let Some(url) = via_gateway("/jump/events") {
        return url;
    }
    format!(
        "https://decentraland.{}/jump/events",
        suffix(ServiceGroup::Events)
    )
}
/// Base of shared place/world links (`?position=x,y` or `?realm=<world>`).
pub fn jump_places() -> String {
    format!("{}/jump/places", host())
}

// Mobile BFF
pub fn mobile_bff() -> String {
    format!(
        "https://mobile-bff.decentraland.{}",
        suffix(ServiceGroup::MobileBff)
    )
}
// Mobile-bff base used by the attestation flow (/attest/* endpoints). Same
// host template as `mobile_bff()`, but resolves through
// `ServiceGroup::Attestation` so QA can target a different env per-group via
// `dclenv=attestation::zone,org`. Dev-only — release clients call
// `mobile_bff()` and bypass the override (see attestation_service.gd).
pub fn attestation_bff() -> String {
    format!(
        "https://mobile-bff.decentraland.{}",
        suffix(ServiceGroup::Attestation)
    )
}
pub fn destinations_api() -> String {
    format!(
        "https://mobile-bff.decentraland.{}/destinations",
        suffix(ServiceGroup::MobileBff)
    )
}
pub fn mobile_events_api() -> String {
    format!(
        "https://mobile-bff.decentraland.{}/events",
        suffix(ServiceGroup::MobileBff)
    )
}
pub fn account_deletion() -> String {
    format!(
        "https://mobile-bff.decentraland.{}/deletion",
        suffix(ServiceGroup::MobileBff)
    )
}
/// Force-update gate. Pinned to the `v2` track: the bare `/app-versions` route serves the
/// frozen legacy row, whose minimum can never be raised again because clients 1.12.0 to
/// 1.13.1 render the update overlay below the startup splash and hang on the spinner
/// instead of showing it. Only builds carrying that fix may read a movable track.
pub fn app_versions() -> String {
    format!(
        "https://mobile-bff.decentraland.{}/app-versions/v2",
        suffix(ServiceGroup::MobileBff)
    )
}
pub fn feature_flags() -> String {
    format!(
        "https://mobile-bff.decentraland.{}/feature-flags",
        suffix(ServiceGroup::MobileBff)
    )
}
pub fn device_support() -> String {
    format!(
        "https://mobile-bff.decentraland.{}/device-support",
        suffix(ServiceGroup::MobileBff)
    )
}
pub fn campaigns() -> String {
    format!(
        "https://mobile-bff.decentraland.{}/campaigns",
        suffix(ServiceGroup::MobileBff)
    )
}

// Intercom ticket proxy (native bug reports, issue #2652).
//
// The proxy holds the Intercom workspace token and forwards ticket creation; the
// client never talks to Intercom directly. It verifies Decentraland signed-fetch
// and allowlists the `Origin` header per environment, so `intercom_origin()` must
// accompany every request or the proxy answers 403.
pub fn intercom_tickets() -> String {
    format!(
        "https://intercom-proxy.decentraland.{}/intercom/tickets",
        suffix(ServiceGroup::IntercomProxy)
    )
}
pub fn intercom_origin() -> String {
    format!(
        "https://play.decentraland.{}",
        suffix(ServiceGroup::IntercomProxy)
    )
}

// Notifications
pub fn notifications_api() -> String {
    if let Some(url) = via_gateway("/notifications") {
        return url;
    }
    format!(
        "https://notifications.decentraland.{}",
        suffix(ServiceGroup::Notifications)
    )
}

// Credits server (IAP purchases + on-chain credits balance). Base host only; the
// IAP client appends paths like /credits/iap/quote and /users/:address/credits.
pub fn credits_server() -> String {
    if let Some(url) = via_gateway("/credits") {
        return url;
    }
    format!(
        "https://credits.decentraland.{}",
        suffix(ServiceGroup::CreditsServer)
    )
}

// Frontend (ungrouped — uses default)
pub fn host() -> String {
    if let Some(gateway) = gateway() {
        return gateway;
    }
    format!("https://decentraland.{}", default_suffix())
}
/// Which web app serves the storefront in an environment.
///
/// The two apps answer on the same domain under a different path AND with a
/// DIFFERENT route table, so a deep link cannot be built by concatenating a path
/// onto `marketplace()`: a legacy path under `/shop` lands on the shop's "Page not
/// found" (that is what broke the backpack recommendations and the "go to
/// marketplace" CTAs on zone).
///
/// | destination | `decentraland/marketplace`      | `decentraland/shop`      |
/// |-------------|---------------------------------|--------------------------|
/// | browse      | `/browse?section=wearables`     | `/items?category=wearable` |
/// | item detail | `/contracts/{c}/items/{i}`      | `/item/{c}/{i}`          |
/// | claim NAME  | `/names/claim`                  | `/items?category=names`  |
///
/// Sources: `webapp/src/modules/routing/locations.ts` (marketplace) and
/// `app/src/App.tsx` + `app/src/lib/routes.ts` (shop).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Storefront {
    /// The classic marketplace, served at `/marketplace`.
    Marketplace,
    /// The new shop, served at `/shop`.
    Shop,
}

impl Storefront {
    /// Path segment the app is served from on a decentraland.<env> host. Unused by
    /// the `today` dev server, which serves its app at the root of localhost.
    fn path(self) -> &'static str {
        match self {
            Self::Marketplace => "marketplace",
            Self::Shop => "shop",
        }
    }
}

/// Storefront serving an environment. Both public envs are on the shop; `today` is a
/// local dev server and keeps the classic routes.
fn storefront(env: DclEnvironment) -> Storefront {
    match env {
        DclEnvironment::Org | DclEnvironment::Zone => Storefront::Shop,
        DclEnvironment::Today => Storefront::Marketplace,
    }
}

/// Storefront root. Both apps redirect it to their own landing page, so it is safe
/// to open directly — but every deeper destination must go through the builders
/// below instead of appending to this.
pub fn marketplace() -> String {
    if let Some(url) = via_gateway("/shop") {
        return url;
    }
    let env = resolved_env(ServiceGroup::Marketplace);
    if env == DclEnvironment::Today {
        "http://localhost:5173".to_string()
    } else {
        format!(
            "https://decentraland.{}/{}",
            suffix(ServiceGroup::Marketplace),
            storefront(env).path()
        )
    }
}

// The route table lives in these three pure functions so both storefronts can be
// asserted without touching the process-wide environment.

fn browse_path(sf: Storefront, section: &str) -> String {
    match sf {
        Storefront::Marketplace => format!("/browse?section={}", section),
        Storefront::Shop => match section {
            "wearables" => "/items?category=wearable".to_string(),
            "emotes" => "/items?category=emote".to_string(),
            // Unknown section → the unfiltered grid, never a 404.
            _ => "/items".to_string(),
        },
    }
}

fn item_path(sf: Storefront, contract_address: &str, item_id: &str) -> String {
    match sf {
        Storefront::Marketplace => format!("/contracts/{}/items/{}", contract_address, item_id),
        Storefront::Shop => format!("/item/{}/{}", contract_address, item_id),
    }
}

fn claim_name_path(sf: Storefront) -> &'static str {
    match sf {
        Storefront::Marketplace => "/names/claim",
        // The shop has no separate claim route: NAMEs is a category that swaps the
        // grid for the registration page (`Assets.tsx` → `NamesPage`).
        Storefront::Shop => "/items?category=names",
    }
}

fn current_storefront() -> Storefront {
    if gateway().is_some() {
        return Storefront::Shop;
    }
    storefront(resolved_env(ServiceGroup::Marketplace))
}

/// Catalog listing for a backpack section — `"wearables"` or `"emotes"`, the values
/// the backpack CTA and the empty-state message already use.
pub fn marketplace_browse(section: &str) -> String {
    format!(
        "{}{}",
        marketplace(),
        browse_path(current_storefront(), section)
    )
}

/// Detail page for a primary/catalog item, from the `contractAddress` + `itemId`
/// the catalog API returns. NOT for a specific token: the shop routes those through
/// `/token/{contract}/{tokenId}` precisely so a tokenId never reaches the item page.
pub fn marketplace_item(contract_address: &str, item_id: &str) -> String {
    format!(
        "{}{}",
        marketplace(),
        item_path(current_storefront(), contract_address, item_id)
    )
}
// Catalog of wearables/items for the recommendations panel. Follows the identity
// env (ServiceGroup::Profile) so the listed items live on the same network as the
// player's wallet. Otherwise (e.g. profile::zone) the catalog returns org/Polygon
// URNs the zone wallet doesn't own and the zone avatar loader can't resolve, so
// the recommendations can't be equipped.
//
// `/v3/catalog/unified` rather than `/v2/catalog`: it reports `priceCredits`, the
// price in the same whole credits the IAP balance is denominated in. v2 only
// reports MANA (wei), a DIFFERENT unit worth ~0.63 credits, so pricing cards off
// it asks the player for more credits than the item costs. The two endpoints do
// not share a response shape — see `marketplace_recommended_section.gd`.
pub fn marketplace_catalog_api() -> String {
    if let Some(url) = via_gateway("/marketplace-api/v3/catalog/unified") {
        return url;
    }
    format!(
        "https://marketplace-api.decentraland.{}/v3/catalog/unified",
        suffix(ServiceGroup::Profile)
    )
}
// Owned-NFTs marketplace API (subgraph-backed) — the same source the web "My
// Assets" uses. Follows the marketplace env (ServiceGroup::Marketplace) so it
// matches where the user browses/buys. Reflects a mint in ~seconds (vs the
// catalyst lambda's minutes), so it's the fast source for detecting a just-bought
// wearable. Base host only; callers append /v1/nfts?... .
pub fn marketplace_api() -> String {
    if let Some(url) = via_gateway("/marketplace-api") {
        return url;
    }
    format!(
        "https://marketplace-api.decentraland.{}",
        suffix(ServiceGroup::Marketplace)
    )
}
/// NAME registration. Follows the marketplace service group like every other
/// storefront link (it used to hardcode `/marketplace` on the default env, which
/// ignored a `marketplace::` override and 404s once the env is on the shop).
pub fn marketplace_claim_name() -> String {
    format!("{}{}", marketplace(), claim_name_path(current_storefront()))
}
pub fn privacy_policy() -> String {
    if let Some(url) = via_gateway("/privacy") {
        return url;
    }
    format!("https://decentraland.{}/privacy", default_suffix())
}
pub fn terms_of_service() -> String {
    if let Some(url) = via_gateway("/terms") {
        return url;
    }
    format!("https://decentraland.{}/terms", default_suffix())
}
pub fn content_policy() -> String {
    if let Some(url) = via_gateway("/content") {
        return url;
    }
    format!("https://decentraland.{}/content", default_suffix())
}

// Proxy (ungrouped — uses default)
pub fn open_sea_proxy() -> String {
    format!("https://opensea.decentraland.{}", default_suffix())
}

/// The realm a launch restores: `stored`, unless it belongs to another deployment than the one
/// selected, where the main realm stands in.
pub fn boot_realm(stored: &str) -> String {
    let under = |origin: &str| {
        stored
            .strip_prefix(origin)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    };
    let foreign = match gateway() {
        Some(gateway) => !under(&gateway),
        None => under(env::DCL_DEV_GATEWAY),
    };
    if foreign {
        main_realm()
    } else {
        stored.to_string()
    }
}

// Fixed (no transformation - used for signed fetch headers)
pub fn origin() -> String {
    "https://decentraland.org".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    // Per-thread so a test can select a gateway without the others seeing it.
    thread_local! {
        pub(super) static GATEWAY: std::cell::RefCell<Option<String>> =
            const { std::cell::RefCell::new(None) };
    }

    fn select_gateway(gateway: &str) {
        GATEWAY.with(|g| *g.borrow_mut() = Some(gateway.to_string()));
    }

    #[test]
    fn test_gateway_serves_services_by_path() {
        select_gateway(env::DCL_DEV_GATEWAY);

        for (url, expected) in [
            (main_realm(), "https://dcl.dev"),
            (peer_content(), "https://dcl.dev/content/"),
            (peer_lambdas(), "https://dcl.dev/lambdas/"),
            (
                worlds_content_server(),
                "https://dcl.dev/worlds-content-server/world/",
            ),
            (
                asset_bundle_registry_profiles(),
                "https://dcl.dev/asset-bundle-registry/profiles",
            ),
            (auth_frontend(), "https://dcl.dev/auth/requests"),
            (auth_mobile_frontend(), "https://dcl.dev/auth/mobile"),
            (auth_api_base(), "https://dcl.dev/auth-api"),
            (auth_api_requests(), "https://dcl.dev/auth-api/requests"),
            (
                comms_gatekeeper(),
                "https://dcl.dev/comms-gatekeeper/get-scene-adapter",
            ),
            (
                comms_gatekeeper_local(),
                "https://dcl.dev/comms-gatekeeper/get-scene-adapter",
            ),
            (archipelago_stats(), "https://dcl.dev/archipelago-ea-stats"),
            (social_api(), "https://dcl.dev/social-api"),
            (
                social_service_stream(),
                "wss://dcl.dev/social-rpc/v1/stream",
            ),
            (places_api(), "https://dcl.dev/places/api"),
            (events_api(), "https://dcl.dev/events/api/events"),
            (jump_events(), "https://dcl.dev/jump/events"),
            (jump_places(), "https://dcl.dev/jump/places"),
            (notifications_api(), "https://dcl.dev/notifications"),
            (credits_server(), "https://dcl.dev/credits"),
            (marketplace(), "https://dcl.dev/shop"),
            (
                marketplace_item("0xabc", "3"),
                "https://dcl.dev/shop/item/0xabc/3",
            ),
            (
                marketplace_catalog_api(),
                "https://dcl.dev/marketplace-api/v3/catalog/unified",
            ),
            (marketplace_api(), "https://dcl.dev/marketplace-api"),
            (privacy_policy(), "https://dcl.dev/privacy"),
        ] {
            assert_eq!(url, expected);
        }
    }

    #[test]
    fn test_gateway_leaves_unserved_services_on_the_environment() {
        select_gateway(env::DCL_DEV_GATEWAY);

        assert_eq!(mobile_bff(), "https://mobile-bff.decentraland.org");
        assert_eq!(
            feature_flags(),
            "https://mobile-bff.decentraland.org/feature-flags"
        );
        assert_eq!(ethereum_rpc(), "https://rpc.decentraland.org/mainnet");
        assert_eq!(
            intercom_tickets(),
            "https://intercom-proxy.decentraland.org/intercom/tickets"
        );
        assert_eq!(origin(), "https://decentraland.org");
    }

    #[test]
    fn test_gateway_keeps_a_plain_http_scheme_on_the_stream() {
        select_gateway("http://localhost:8080");
        assert_eq!(
            social_service_stream(),
            "ws://localhost:8080/social-rpc/v1/stream"
        );
    }

    #[cfg(feature = "use_pulse")]
    #[test]
    fn test_pulse_relay_follows_only_the_dcl_dev_gateway() {
        select_gateway("http://localhost:8080");
        assert_eq!(pulse_server(), "pulse-server.decentraland.org");
        select_gateway(env::DCL_DEV_GATEWAY);
        assert_eq!(pulse_server(), "dcl-one-poc-rt.decentraland.zone");
    }

    #[test]
    fn test_boot_realm_stays_within_the_selected_deployment() {
        let org_main = "https://realm-provider-ea.decentraland.org/main";
        let dev_world = "https://dcl.dev/worlds-content-server/world/foo.dcl.eth/";

        assert_eq!(boot_realm(org_main), org_main);
        assert_eq!(boot_realm(""), "");
        assert_eq!(boot_realm("https://dcl.dev/"), org_main);
        assert_eq!(boot_realm(dev_world), org_main);
        assert_eq!(
            boot_realm("https://dcl.developer.example/"),
            "https://dcl.developer.example/"
        );

        select_gateway(env::DCL_DEV_GATEWAY);
        assert_eq!(boot_realm(dev_world), dev_world);
        assert_eq!(boot_realm("https://dcl.dev/"), "https://dcl.dev/");
        assert_eq!(boot_realm(org_main), "https://dcl.dev");
        assert_eq!(boot_realm(""), "https://dcl.dev");
    }

    #[test]
    fn test_default_env_is_org() {
        assert_eq!(default_suffix(), "org");
    }

    #[test]
    fn test_peer_base_org() {
        assert_eq!(peer_base(), "https://peer.decentraland.org");
    }

    #[test]
    fn test_peer_content_uses_peer_base() {
        assert_eq!(peer_content(), format!("{}/content/", peer_base()));
    }

    #[test]
    fn test_peer_lambdas_uses_peer_base() {
        assert_eq!(peer_lambdas(), format!("{}/lambdas/", peer_base()));
    }

    #[test]
    fn test_storefront_routes_per_env() {
        // Only the localhost dev build stays on /marketplace.
        assert_eq!(storefront(DclEnvironment::Zone), Storefront::Shop);
        assert_eq!(storefront(DclEnvironment::Org), Storefront::Shop);
        assert_eq!(storefront(DclEnvironment::Today), Storefront::Marketplace);

        // Every destination the client links to, in both route tables. The shop
        // does not answer the classic paths at all, so a mix-up is a 404 rather
        // than a redirect — which is exactly how this broke on zone.
        for (sf, browse, item, claim) in [
            (
                Storefront::Marketplace,
                "/browse?section=wearables",
                "/contracts/0xabc/items/3",
                "/names/claim",
            ),
            (
                Storefront::Shop,
                "/items?category=wearable",
                "/item/0xabc/3",
                "/items?category=names",
            ),
        ] {
            assert_eq!(browse_path(sf, "wearables"), browse);
            assert_eq!(item_path(sf, "0xabc", "3"), item);
            assert_eq!(claim_name_path(sf), claim);
        }

        assert_eq!(
            browse_path(Storefront::Marketplace, "emotes"),
            "/browse?section=emotes"
        );
        assert_eq!(
            browse_path(Storefront::Shop, "emotes"),
            "/items?category=emote"
        );
        // An unrecognized section must still land on a real page.
        assert_eq!(browse_path(Storefront::Shop, "hats"), "/items");
    }

    #[test]
    fn test_origin_is_fixed() {
        assert_eq!(origin(), "https://decentraland.org");
    }

    #[test]
    fn test_all_urls_valid() {
        let urls = [
            auth_frontend(),
            auth_mobile_frontend(),
            auth_api_base(),
            auth_api_requests(),
            main_realm(),
            worlds_content_server(),
            peer_base(),
            peer_content(),
            peer_lambdas(),
            comms_gatekeeper(),
            comms_gatekeeper_local(),
            social_api(),
            social_service_stream(),
            archipelago_stats(),
            ethereum_rpc(),
            places_api(),
            events_api(),
            mobile_events_api(),
            notifications_api(),
            credits_server(),
            mobile_bff(),
            host(),
            marketplace(),
            marketplace_claim_name(),
            privacy_policy(),
            terms_of_service(),
            content_policy(),
            jump_events(),
            jump_places(),
            account_deletion(),
            intercom_tickets(),
            intercom_origin(),
            open_sea_proxy(),
            origin(),
        ];

        for url in urls {
            assert!(
                url.starts_with("https://") || url.starts_with("wss://"),
                "Invalid URL: {}",
                url
            );
        }
    }
}
