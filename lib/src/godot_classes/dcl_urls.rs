//! Godot bindings for the centralized URL management system.

use godot::prelude::*;

use crate::urls;

/// Godot class providing access to Decentraland URLs.
///
/// All methods are static. URLs are automatically transformed based on the
/// current environment (org, zone, today) set via `DclGlobal.set_dcl_environment()`.
#[derive(GodotClass)]
#[class(init, base=RefCounted)]
pub struct DclUrls {
    _base: Base<RefCounted>,
}

#[godot_api]
impl DclUrls {
    // Auth
    #[func]
    pub fn auth_frontend() -> GString {
        urls::auth_frontend().to_godot()
    }
    #[func]
    pub fn auth_mobile_frontend() -> GString {
        urls::auth_mobile_frontend().to_godot()
    }
    #[func]
    pub fn auth_api_base() -> GString {
        urls::auth_api_base().to_godot()
    }
    #[func]
    pub fn auth_api_requests() -> GString {
        urls::auth_api_requests().to_godot()
    }

    // Content
    #[func]
    pub fn main_realm() -> GString {
        urls::main_realm().to_godot()
    }
    #[func]
    pub fn boot_realm(stored: GString) -> GString {
        urls::boot_realm(&stored.to_string()).to_godot()
    }
    #[func]
    pub fn worlds_content_server() -> GString {
        urls::worlds_content_server().to_godot()
    }
    #[func]
    pub fn peer_base() -> GString {
        urls::peer_base().to_godot()
    }
    #[func]
    pub fn peer_content() -> GString {
        urls::peer_content().to_godot()
    }
    #[func]
    pub fn peer_lambdas() -> GString {
        urls::peer_lambdas().to_godot()
    }

    // Comms
    #[func]
    pub fn comms_gatekeeper() -> GString {
        urls::comms_gatekeeper().to_godot()
    }
    #[func]
    pub fn comms_gatekeeper_local() -> GString {
        urls::comms_gatekeeper_local().to_godot()
    }
    #[func]
    pub fn social_api() -> GString {
        urls::social_api().to_godot()
    }
    #[func]
    pub fn social_service_stream() -> GString {
        urls::social_service_stream().to_godot()
    }
    #[func]
    pub fn archipelago_stats() -> GString {
        urls::archipelago_stats().to_godot()
    }

    // Web3
    #[func]
    pub fn ethereum_rpc() -> GString {
        urls::ethereum_rpc().to_godot()
    }
    #[func]
    pub fn ethereum_rpc_with_project(project: GString) -> GString {
        urls::ethereum_rpc_with_project(&project.to_string()).to_godot()
    }

    // API
    #[func]
    pub fn places_api() -> GString {
        urls::places_api().to_godot()
    }
    #[func]
    pub fn destinations_api() -> GString {
        urls::destinations_api().to_godot()
    }
    #[func]
    pub fn events_api() -> GString {
        urls::events_api().to_godot()
    }
    #[func]
    pub fn mobile_events_api() -> GString {
        urls::mobile_events_api().to_godot()
    }
    #[func]
    pub fn notifications_api() -> GString {
        urls::notifications_api().to_godot()
    }
    #[func]
    pub fn credits_server() -> GString {
        urls::credits_server().to_godot()
    }
    #[func]
    pub fn mobile_bff() -> GString {
        urls::mobile_bff().to_godot()
    }
    #[func]
    pub fn attestation_bff() -> GString {
        urls::attestation_bff().to_godot()
    }

    // Frontend
    #[func]
    pub fn host() -> GString {
        urls::host().to_godot()
    }
    #[func]
    pub fn marketplace() -> GString {
        urls::marketplace().to_godot()
    }
    /// Catalog listing for a backpack section ("wearables" / "emotes"). Use this
    /// instead of appending a path to `marketplace()`: the classic marketplace and
    /// the new shop have different route tables.
    #[func]
    pub fn marketplace_browse(section: GString) -> GString {
        urls::marketplace_browse(&section.to_string()).to_godot()
    }
    /// Detail page for a catalog item, from the `contractAddress` + `itemId` the
    /// catalog API returns.
    #[func]
    pub fn marketplace_item(contract_address: GString, item_id: GString) -> GString {
        urls::marketplace_item(&contract_address.to_string(), &item_id.to_string()).to_godot()
    }
    #[func]
    pub fn marketplace_catalog_api() -> GString {
        urls::marketplace_catalog_api().to_godot()
    }
    #[func]
    pub fn marketplace_api() -> GString {
        urls::marketplace_api().to_godot()
    }
    #[func]
    pub fn marketplace_claim_name() -> GString {
        urls::marketplace_claim_name().to_godot()
    }
    #[func]
    pub fn privacy_policy() -> GString {
        urls::privacy_policy().to_godot()
    }
    #[func]
    pub fn terms_of_service() -> GString {
        urls::terms_of_service().to_godot()
    }
    #[func]
    pub fn content_policy() -> GString {
        urls::content_policy().to_godot()
    }
    #[func]
    pub fn jump_events() -> GString {
        urls::jump_events().to_godot()
    }
    #[func]
    pub fn jump_places() -> GString {
        urls::jump_places().to_godot()
    }
    #[func]
    pub fn account_deletion() -> GString {
        urls::account_deletion().to_godot()
    }
    #[func]
    pub fn intercom_tickets() -> GString {
        urls::intercom_tickets().to_godot()
    }
    #[func]
    pub fn intercom_origin() -> GString {
        urls::intercom_origin().to_godot()
    }
    #[func]
    pub fn app_versions() -> GString {
        urls::app_versions().to_godot()
    }
    #[func]
    pub fn feature_flags() -> GString {
        urls::feature_flags().to_godot()
    }
    #[func]
    pub fn device_support() -> GString {
        urls::device_support().to_godot()
    }

    #[func]
    pub fn campaigns() -> GString {
        urls::campaigns().to_godot()
    }

    // Proxy
    #[func]
    pub fn open_sea_proxy() -> GString {
        urls::open_sea_proxy().to_godot()
    }

    // Fixed
    #[func]
    pub fn origin() -> GString {
        urls::origin().to_godot()
    }
}
