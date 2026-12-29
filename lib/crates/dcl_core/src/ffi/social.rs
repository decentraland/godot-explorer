//! FFI for the shell's friends client: request signing scoped to the social service, the blocked
//! list the engine enforces, and the players around the user.

use super::{core, CoreError};
use crate::app::NearbyPlayer;
use crate::social::{self, SignError};

impl From<SignError> for CoreError {
    fn from(error: SignError) -> Self {
        Self::InvalidCall {
            detail: error.to_string(),
        }
    }
}

#[derive(Clone, Debug, uniffi::Record)]
pub struct SignedHeader {
    pub name: String,
    pub value: String,
}

/// Signed-fetch headers for one request to the social API, or for the upgrade of its `/v1/stream`
/// WebSocket. Any other host is refused.
#[uniffi::export]
pub async fn social_signed_headers(
    method: String,
    url: String,
) -> Result<Vec<SignedHeader>, CoreError> {
    let core = core()?;
    let headers = core
        .handle()
        .spawn(async move { social::signed_headers(core, &method, &url).await })
        .await
        .map_err(|e| CoreError::InvalidCall {
            detail: e.to_string(),
        })??;
    Ok(headers
        .into_iter()
        .map(|(name, value)| SignedHeader { name, value })
        .collect())
}

/// Everyone the user blocked or was blocked by; the engine hides their avatars and chat.
#[uniffi::export]
pub fn set_blocked_users(addresses: Vec<String>) -> Result<(), CoreError> {
    core()?.with_app(|app| app.set_blocked(addresses));
    Ok(())
}

/// Text only: the engine's social blacklist would also suppress voice.
#[uniffi::export]
pub fn set_chat_mutes(addresses: Vec<String>) -> Result<(), CoreError> {
    core()?.with_app(|app| app.set_chat_mutes(addresses));
    Ok(())
}

/// The remote players of the current world; `nearby` events bring the changes.
#[uniffi::export]
pub fn nearby_players() -> Result<Vec<NearbyPlayer>, CoreError> {
    Ok(core()?.with_app(|app| app.nearby().to_vec()))
}
