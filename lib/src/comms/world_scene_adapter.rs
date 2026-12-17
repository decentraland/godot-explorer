use std::sync::Arc;

use godot::prelude::*;
use http::{Method, Uri};

use crate::{
    auth::{ephemeral_auth_chain::EphemeralAuthChain, wallet},
    comms::signed_login::{SignedLoginMeta, SignedLoginResponse},
    godot_classes::dcl_realm::DclRealm,
    http_request::{
        http_queue_requester::HttpQueueRequester,
        request_response::{RequestOption, ResponseEnum, ResponseType},
    },
};

/// The realm URL and shared secret to ask the world's server with, when the player entered a
/// password-protected world; `None` keeps the gatekeeper path for every other realm.
pub fn world_secret(realm: &Gd<DclRealm>) -> Option<(String, String)> {
    let realm = realm.bind();
    let secret = realm.get_realm_credential().to_string();
    (!secret.is_empty()).then(|| (realm.get_realm_url().to_string(), secret))
}

/// Scene room of a password-protected world, asked of the world's own server instead of
/// comms-gatekeeper: the gatekeeper only admits the owner and allow-listed wallets, while this
/// endpoint checks the shared secret carried in the signed metadata (#2651).
pub async fn get_world_scene_adapter(
    http_requester: Arc<HttpQueueRequester>,
    realm_url: &str,
    realm_name: &str,
    scene_id: &str,
    secret: String,
    ephemeral_auth_chain: &EphemeralAuthChain,
) -> Result<String, String> {
    let origin = Uri::try_from(realm_url).map_err(|e| format!("Invalid realm URL: {e}"))?;
    let parts = origin.clone().into_parts();
    let (Some(scheme), Some(authority)) = (parts.scheme, parts.authority) else {
        return Err(format!("Realm URL has no origin: {realm_url}"));
    };
    let url = format!("{scheme}://{authority}/worlds/{realm_name}/scenes/{scene_id}/comms");
    let uri = url
        .parse::<Uri>()
        .map_err(|e| format!("Invalid world comms URL: {e}"))?;

    let meta = SignedLoginMeta::new(true, origin, Some(secret));
    let headers =
        wallet::sign_request(Method::POST.as_str(), &uri, ephemeral_auth_chain, meta).await;

    let response = http_requester
        .request(
            RequestOption::new(
                0,
                url,
                Method::POST,
                ResponseType::AsJson,
                None,
                Some(headers.into_iter().collect()),
                None,
            ),
            0,
        )
        .await
        .map_err(|e| format!("Request failed: {}", e.error_message))?;

    if !response.status_code.is_success() {
        return Err(format!("HTTP error: {}", response.status_code));
    }

    let ResponseEnum::Json(Ok(json)) = response
        .response_data
        .map_err(|e| format!("Response data error: {e}"))?
    else {
        return Err("Unexpected response type".to_string());
    };
    serde_json::from_value::<SignedLoginResponse>(json)
        .map_err(|e| format!("JSON value parse error: {e}"))?
        .fixed_adapter
        .ok_or_else(|| "World comms response had no fixedAdapter".to_string())
}
