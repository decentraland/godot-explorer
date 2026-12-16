//! FFI for the places domain: the signed calls for places, event reminders, credits and rewards.
//! Each call is typed; the identity key stays in the core.

use std::future::Future;

use super::{core, CoreError};
use crate::places::{self, CreditsBalance, Place, PlaceUserState, SignedClient, SignedError, Vote};

impl From<SignedError> for CoreError {
    fn from(error: SignedError) -> Self {
        Self::InvalidCall {
            detail: error.to_string(),
        }
    }
}

/// Runs `call` on the core runtime with the client of the signed-in account, so the HTTP stack has
/// a tokio context whatever executor the foreign side polls from.
pub(super) async fn on_core<T, F, Fut>(call: F) -> Result<T, CoreError>
where
    T: Send + 'static,
    F: FnOnce(SignedClient) -> Fut + Send + 'static,
    Fut: Future<Output = Result<T, SignedError>> + Send + 'static,
{
    let core = core()?;
    core.handle()
        .spawn(async move {
            let client = SignedClient::live(core)?;
            call(client).await
        })
        .await
        .map_err(|e| CoreError::InvalidCall {
            detail: e.to_string(),
        })?
        .map_err(CoreError::from)
}

/// One page of the user's favorite places; `search` narrows it by text (and ignores `offset`).
#[uniffi::export]
pub async fn favorite_places(
    offset: u32,
    limit: u32,
    search: Option<String>,
) -> Result<Vec<Place>, CoreError> {
    on_core(move |client| async move {
        places::favorite_places(&client, offset, limit, search.as_deref()).await
    })
    .await
}

/// The user's favorite flag and vote on a place; `None` when the service does not know it.
#[uniffi::export]
pub async fn place_user_state(
    place_id: String,
    is_world: bool,
) -> Result<Option<PlaceUserState>, CoreError> {
    on_core(
        move |client| async move { places::place_user_state(&client, &place_id, is_world).await },
    )
    .await
}

#[uniffi::export]
pub async fn set_favorite(place_id: String, value: bool, is_world: bool) -> Result<(), CoreError> {
    on_core(move |client| async move {
        places::set_favorite(&client, &place_id, value, is_world).await
    })
    .await
}

#[uniffi::export]
pub async fn vote(place_id: String, choice: Vote, is_world: bool) -> Result<(), CoreError> {
    on_core(move |client| async move { places::vote(&client, &place_id, choice, is_world).await })
        .await
}

/// Sets or clears the user's reminder on an event.
#[uniffi::export]
pub async fn set_event_reminder(event_id: String, on: bool) -> Result<(), CoreError> {
    on_core(move |client| async move { places::set_event_reminder(&client, &event_id, on).await })
        .await
}

/// Whether the signed-in user has a reminder on an event.
#[uniffi::export]
pub async fn event_attending(event_id: String) -> Result<bool, CoreError> {
    on_core(move |client| async move { places::event_attending(&client, &event_id).await }).await
}

/// Spendable credits of the signed-in wallet.
#[uniffi::export]
pub async fn credits_balance() -> Result<CreditsBalance, CoreError> {
    on_core(|client| async move { places::credits_balance(&client).await }).await
}

/// Files a bug report as an Intercom ticket and returns its id. `coordinates` is filled in from
/// the world the player is in when the shell leaves it empty.
#[uniffi::export]
pub async fn submit_bug_report(mut report: places::BugReportInput) -> Result<String, CoreError> {
    if report.coordinates.is_empty() {
        if let Some(crate::app::State::InWorld { parcel, .. }) = core()
            .ok()
            .map(|core| core.with_app(|app| app.state().clone()))
        {
            report.coordinates = format!("{},{}", parcel.x, parcel.y);
        }
    }
    on_core(move |client| async move { places::submit_bug_report(&client, &report).await }).await
}

/// The issue types a bug report can be filed under.
#[uniffi::export]
pub fn bug_report_issue_types() -> Vec<places::IssueType> {
    places::issue_types()
}

/// Claims the reward of the campaign named `campaign` (`MobilePet`) for the signed-in wallet and
/// reports the attempt.
#[uniffi::export]
pub async fn claim_reward(campaign: String) -> Result<places::RewardClaim, CoreError> {
    let campaign = places::reward_campaign(&campaign).ok_or_else(|| CoreError::InvalidCall {
        detail: format!("unknown reward campaign {campaign}"),
    })?;
    let core = core()?;
    let account =
        core.with_session(
            |s| match (s.is_thirdweb_guest, s.is_thirdweb_guest_upgraded) {
                (false, _) => "wallet",
                (true, false) => "guest",
                (true, true) => "upgraded_guest",
            },
        );
    core.handle()
        .spawn(async move {
            let started = std::time::Instant::now();
            let now = (crate::clock::unix_time_ms() / 1000) as i64;
            let (result, detail) = match SignedClient::live(core) {
                Ok(client) => places::claim_reward(&client, campaign, now).await,
                Err(_) => (
                    places::RewardClaim::Failed {
                        reason: places::ClaimFailure::WalletRequired,
                    },
                    String::new(),
                ),
            };
            if let places::RewardClaim::Failed { reason } = result {
                tracing::warn!(
                    "reward claim failed: {} {}: {detail}",
                    campaign.name,
                    reason.metrics_name()
                );
            }
            places::track_reward_claim(campaign, result, account, started.elapsed());
            result
        })
        .await
        .map_err(|e| CoreError::InvalidCall {
            detail: e.to_string(),
        })
}
