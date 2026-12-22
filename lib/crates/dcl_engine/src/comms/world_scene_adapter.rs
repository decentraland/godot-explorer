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

#[derive(Debug, PartialEq)]
pub enum WorldSceneAdapterError {
    /// `401`: banned, deny-listed or platform-banned.
    Banned,
    /// `403`: the shared secret no longer matches (the owner changed it). Terminal too, since
    /// the world server counts each rejected attempt against the rate limit it shares with the
    /// main room, but the player needs a new password, not a ban notice.
    SecretRejected,
    Other(String),
}

/// The realm URL and shared secret to ask the world's server with, when the player entered a
/// password-protected world; `None` keeps the gatekeeper path for every other realm.
pub fn world_secret(realm: &Gd<DclRealm>) -> Option<(String, String)> {
    let realm = realm.bind();
    world_secret_for(
        &realm.get_realm_name().to_string(),
        &realm.realm_url.to_string(),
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

/// The comms URL and the realm URI it was derived from, which the signed metadata needs.
fn world_scene_comms_url(
    realm_url: &str,
    realm_name: &str,
    scene_id: &str,
) -> Result<(String, Uri), String> {
    let origin = Uri::try_from(realm_url).map_err(|e| format!("Invalid realm URL: {e}"))?;
    let parts = origin.clone().into_parts();
    let (Some(scheme), Some(authority)) = (parts.scheme, parts.authority) else {
        return Err(format!("Realm URL has no origin: {realm_url}"));
    };
    let url = format!("{scheme}://{authority}/worlds/{realm_name}/scenes/{scene_id}/comms");
    Ok((url, origin))
}

/// Both statuses are terminal but mean different things to the player, so they stay apart.
fn refusal(status: StatusCode) -> Option<WorldSceneAdapterError> {
    match status {
        StatusCode::UNAUTHORIZED => Some(WorldSceneAdapterError::Banned),
        StatusCode::FORBIDDEN => Some(WorldSceneAdapterError::SecretRejected),
        _ => None,
    }
}

/// Scene room of a password-protected world, asked of the world's own server instead of
/// comms-gatekeeper: the gatekeeper only admits the owner and allow-listed wallets, while this
/// endpoint checks the shared secret carried in the signed metadata (#2651). The world server
/// is assumed to be the realm URL's origin, as it is for every deployed worlds server.
pub async fn get_world_scene_adapter(
    http_requester: Arc<HttpQueueRequester>,
    realm_url: &str,
    realm_name: &str,
    scene_id: &str,
    secret: String,
    ephemeral_auth_chain: &EphemeralAuthChain,
) -> Result<String, WorldSceneAdapterError> {
    let (url, origin) = world_scene_comms_url(realm_url, realm_name, scene_id)
        .map_err(WorldSceneAdapterError::Other)?;
    let uri = url
        .parse::<Uri>()
        .map_err(|e| WorldSceneAdapterError::Other(format!("Invalid world comms URL: {e}")))?;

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

    if let Some(refused) = refusal(response.status_code) {
        return Err(refused);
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
            world_scene_comms_url(WORLD_URL, "meshroom.dcl.eth", "bafyscene").unwrap().0,
            "https://worlds-content-server.decentraland.org/worlds/meshroom.dcl.eth/scenes/bafyscene/comms"
        );
    }

    #[test]
    fn comms_url_ignores_the_realm_path_and_keeps_the_port() {
        assert_eq!(
            world_scene_comms_url("http://localhost:8000/world/a.dcl.eth", "a.dcl.eth", "s")
                .unwrap()
                .0,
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
    fn comms_url_hands_back_the_realm_origin_it_parsed() {
        let (_, origin) = world_scene_comms_url(WORLD_URL, "meshroom.dcl.eth", "s").unwrap();
        assert_eq!(origin.to_string(), WORLD_URL);
    }

    #[test]
    fn a_ban_and_a_rejected_secret_are_terminal_and_stay_apart() {
        assert_eq!(
            refusal(StatusCode::UNAUTHORIZED),
            Some(WorldSceneAdapterError::Banned)
        );
        assert_eq!(
            refusal(StatusCode::FORBIDDEN),
            Some(WorldSceneAdapterError::SecretRejected)
        );
    }

    #[test]
    fn other_statuses_stay_retryable() {
        assert_eq!(refusal(StatusCode::TOO_MANY_REQUESTS), None);
        assert_eq!(refusal(StatusCode::NOT_FOUND), None);
        assert_eq!(refusal(StatusCode::SERVICE_UNAVAILABLE), None);
    }
}
