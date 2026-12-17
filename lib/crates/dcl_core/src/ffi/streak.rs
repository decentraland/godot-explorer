//! FFI for the 7-day login streak (`crate::streak`): the core counts the days and claims the
//! rewards; the shell draws the Discover widget and the modals.

use super::{core, CoreError};
use crate::{
    analytics::session::unix_now,
    places::{self, ClaimFailure, RewardClaim, SignedClient},
    streak::{self, StreakDebugAction, StreakModal, StreakView},
};

fn wallet() -> Result<Option<String>, CoreError> {
    Ok(core()?
        .hub()
        .with_session(|s| s.try_address().map(|a| format!("{a:#x}"))))
}

fn signed_in_wallet() -> Result<String, CoreError> {
    wallet()?.ok_or_else(|| CoreError::InvalidCall {
        detail: "no account is signed in".to_string(),
    })
}

fn today() -> i64 {
    streak::local_day(unix_now())
}

/// The Discover widget of the signed-in account.
#[uniffi::export]
pub fn streak_view() -> Result<StreakView, CoreError> {
    let wallet = signed_in_wallet()?;
    Ok(streak::global(core()?).view(&wallet, today()))
}

/// What the modal shows when the widget opens it.
#[uniffi::export]
pub fn streak_modal() -> Result<StreakModal, CoreError> {
    let wallet = signed_in_wallet()?;
    Ok(streak::global(core()?).current_modal(&wallet, today()))
}

/// Asked once per Discover landing: the celebration of a jump-in that counted, else the reminder
/// of a day not counted yet; each shows once.
#[uniffi::export]
pub fn streak_landing_modal() -> Result<Option<StreakModal>, CoreError> {
    let wallet = signed_in_wallet()?;
    Ok(streak::global(core()?).take_landing_modal(&wallet, today()))
}

/// Gives the landing modal back when it never reached the screen, so the next landing shows it.
#[uniffi::export]
pub fn streak_requeue_landing() -> Result<(), CoreError> {
    let wallet = signed_in_wallet()?;
    streak::global(core()?).requeue_landing(&wallet);
    Ok(())
}

/// Claims every reward waiting for the signed-in wallet. Returns why a claim failed, or nothing
/// when all of them were granted.
#[uniffi::export]
pub async fn streak_claim() -> Result<Option<ClaimFailure>, CoreError> {
    let core = core()?;
    let wallet = signed_in_wallet()?;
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
            let streak = streak::global(core);
            let days = streak.claimable(&wallet);
            let Ok(client) = SignedClient::live(core) else {
                return Some(ClaimFailure::WalletRequired);
            };
            let client = &client;
            let now = (crate::clock::unix_time_ms() / 1000) as i64;
            streak
                .claim(&wallet, &days, move |day| async move {
                    let Some(campaign) = streak::campaign_for(day) else {
                        return Err((ClaimFailure::NotAvailable, format!("no_campaign:{day}")));
                    };
                    let started = std::time::Instant::now();
                    let (result, detail) = places::claim_reward(client, campaign, now).await;
                    places::track_reward_claim(campaign, result, account, started.elapsed());
                    match result {
                        RewardClaim::Failed { reason } => {
                            tracing::warn!(
                                "streak claim failed: {} {}: {detail}",
                                campaign.name,
                                reason.metrics_name()
                            );
                            Err((reason, detail))
                        }
                        _ => Ok(()),
                    }
                })
                .await
        })
        .await
        .map_err(|e| CoreError::InvalidCall {
            detail: e.to_string(),
        })
}

/// Settings › Dev Tools: moves the streak's calendar, or wipes it.
#[uniffi::export]
pub fn streak_debug(action: StreakDebugAction) -> Result<(), CoreError> {
    let wallet = signed_in_wallet()?;
    streak::global(core()?).debug(&wallet, action, today());
    Ok(())
}
