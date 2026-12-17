use std::sync::Arc;

use godot::prelude::*;
use http::{Method, StatusCode, Uri};

use crate::{
    auth::{ephemeral_auth_chain::EphemeralAuthChain, wallet},
    comms::signed_login::{SignedLoginMeta, SignedLoginResponse},
    godot_classes::dcl_realm::DclRealm,
    http_request::{
        http_queue_requester::HttpQueueRequester,
        request_response::{RequestOption, ResponseEnum, ResponseType},
    },
};

pub enum WorldSceneAdapterError {
    /// `401` (banned or deny-listed) or `403` (the secret no longer matches, which the world
    /// server counts against its shared-secret rate limit, the same one as the main room):
    /// retrying cannot succeed and only digs the lock deeper.
    Refused,
    Other(String),
}

/// The realm URL and shared secret to ask the world's server with, when the player entered a
/// password-protected world; `None` keeps the gatekeeper path for every other realm.
pub fn world_secret(realm: &Gd<DclRealm>) -> Option<(String, String)> {
    let realm = realm.bind();
    world_secret_for(
        &realm.get_realm_name().to_string(),
        &realm.get_realm_url().to_string(),
        &realm.get_realm_credential().to_string(),
    )
}

fn world_secret_for(
    realm_name: &str,
    realm_url: &str,
    credential: &str,
) -> Option<(String, String)> {
    let is_world = realm_name.to_lowercase().ends_with(".eth");
    (is_world && !credential.is_empty()).then(|| (realm_url.to_string(), credential.to_string()))
}

fn world_scene_comms_url(
    realm_url: &str,
    realm_name: &str,
    scene_id: &str,
) -> Result<String, String> {
    let parts = Uri::try_from(realm_url)
        .map_err(|e| format!("Invalid realm URL: {e}"))?
        .into_parts();
    let (Some(scheme), Some(authority)) = (parts.scheme, parts.authority) else {
        return Err(format!("Realm URL has no origin: {realm_url}"));
    };
    Ok(format!(
        "{scheme}://{authority}/worlds/{realm_name}/scenes/{scene_id}/comms"
    ))
}

fn is_refusal(status: StatusCode) -> bool {
    status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN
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
) -> Result<String, WorldSceneAdapterError> {
    let other = WorldSceneAdapterError::Other;
    let url = world_scene_comms_url(realm_url, realm_name, scene_id).map_err(other)?;
    let uri = url
        .parse::<Uri>()
        .map_err(|e| WorldSceneAdapterError::Other(format!("Invalid world comms URL: {e}")))?;
    let origin = Uri::try_from(realm_url)
        .map_err(|e| WorldSceneAdapterError::Other(format!("Invalid realm URL: {e}")))?;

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
        .map_err(|e| {
            WorldSceneAdapterError::Other(format!("Request failed: {}", e.error_message))
        })?;

    if is_refusal(response.status_code) {
        return Err(WorldSceneAdapterError::Refused);
    }
    if !response.status_code.is_success() {
        return Err(WorldSceneAdapterError::Other(format!(
            "HTTP error: {}",
            response.status_code
        )));
    }

    let ResponseEnum::Json(Ok(json)) = response
        .response_data
        .map_err(|e| WorldSceneAdapterError::Other(format!("Response data error: {e}")))?
    else {
        return Err(WorldSceneAdapterError::Other(
            "Unexpected response type".to_string(),
        ));
    };
    serde_json::from_value::<SignedLoginResponse>(json)
        .map_err(|e| WorldSceneAdapterError::Other(format!("JSON value parse error: {e}")))?
        .fixed_adapter
        .ok_or_else(|| {
            WorldSceneAdapterError::Other("World comms response had no fixedAdapter".to_string())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORLD_URL: &str =
        "https://worlds-content-server.decentraland.org/world/meshroom.dcl.eth/";

    #[test]
    fn comms_url_uses_the_realm_origin_and_names_in_order() {
        assert_eq!(
            world_scene_comms_url(WORLD_URL, "meshroom.dcl.eth", "bafyscene").unwrap(),
            "https://worlds-content-server.decentraland.org/worlds/meshroom.dcl.eth/scenes/bafyscene/comms"
        );
    }

    #[test]
    fn comms_url_ignores_the_realm_path_and_keeps_the_port() {
        assert_eq!(
            world_scene_comms_url("http://localhost:8000/world/a.dcl.eth", "a.dcl.eth", "s")
                .unwrap(),
            "http://localhost:8000/worlds/a.dcl.eth/scenes/s/comms"
        );
    }

    #[test]
    fn comms_url_rejects_a_realm_url_without_an_origin() {
        assert!(world_scene_comms_url("/world/meshroom.dcl.eth", "meshroom.dcl.eth", "s").is_err());
        assert!(world_scene_comms_url("not a url", "meshroom.dcl.eth", "s").is_err());
    }

    #[test]
    fn secret_only_applies_to_a_world_with_a_credential() {
        let some = world_secret_for("meshroom.dcl.eth", WORLD_URL, "pw");
        assert_eq!(some, Some((WORLD_URL.to_string(), "pw".to_string())));
        assert!(world_secret_for("MeshRoom.DCL.ETH", WORLD_URL, "pw").is_some());
        assert!(world_secret_for("meshroom.dcl.eth", WORLD_URL, "").is_none());
    }

    #[test]
    fn a_stale_credential_never_reroutes_a_non_world_realm() {
        assert!(world_secret_for("main", "https://peer.decentraland.org", "pw").is_none());
        assert!(world_secret_for("", "", "pw").is_none());
    }

    #[test]
    fn only_401_and_403_are_refusals() {
        assert!(is_refusal(StatusCode::UNAUTHORIZED));
        assert!(is_refusal(StatusCode::FORBIDDEN));
        assert!(!is_refusal(StatusCode::TOO_MANY_REQUESTS));
        assert!(!is_refusal(StatusCode::NOT_FOUND));
        assert!(!is_refusal(StatusCode::SERVICE_UNAVAILABLE));
    }
}
