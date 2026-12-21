//! Wearable rewards the app claims itself, the client side of Genesis Plaza's dispensers
//! (`claim.ts`): a signed POST to the rewards server assigns the campaign's item to the wallet.

use std::time::Duration;

use serde_json::{json, Value};

use super::signed::{SignedClient, SignedError};
use crate::{
    analytics::{
        data_definition::{SegmentEvent, SegmentEventRequestResult},
        global::analytics,
    },
    realm, urls,
};

/// A fresh claim echoes back a recent `assigned_at`; an older one means the wallet already had it.
const ALREADY_OWNED_AFTER_SECONDS: i64 = 120;

pub struct Campaign {
    pub name: &'static str,
    pub id: &'static str,
    pub key: &'static str,
    /// Collection address and token id, for a campaign whose key grants from a pool of items.
    pub assign: Option<(&'static str, &'static str)>,
}

/// The campaigns the app claims, by name; ids and keys come from the rewards dashboard.
const CAMPAIGNS: &[Campaign] = &[Campaign {
    name: "MobilePet",
    id: "fcfd9412-38f7-4b44-92f6-17a0f10ae53b",
    key:
        "Vn0WimL5RjKMpIeDoJIvHfz9lBI490tEkvYXoPEK5Ts=.3QEbxeMg9QXkY/vZrcZyDUYNL0MFrHFatF/KZJ1g7WA=",
    assign: None,
}];

pub fn reward_campaign(name: &str) -> Option<&'static Campaign> {
    CAMPAIGNS.iter().find(|campaign| campaign.name == name)
}

/// Why a claim granted nothing. Only `Network` changes what the player reads.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum ClaimFailure {
    WalletRequired,
    /// The campaign is disabled, finished or unknown to the server.
    NotAvailable,
    OutOfStock,
    /// Accepted, but no item came back: the wallet's limit was used or the stock ran out.
    NothingGranted,
    /// The server could not verify the player's session on the catalyst.
    SessionUnverified,
    Network,
    ServerError,
    /// The server refused the request itself: a setup problem on our side.
    Rejected,
    Unknown,
}

impl ClaimFailure {
    /// The reason 1.x's metrics ship.
    pub fn metrics_name(self) -> &'static str {
        match self {
            Self::WalletRequired => "wallet_required",
            Self::NotAvailable => "not_available",
            Self::OutOfStock => "out_of_stock",
            Self::NothingGranted => "nothing_granted",
            Self::SessionUnverified => "session_unverified",
            Self::Network => "network",
            Self::ServerError => "server_error",
            Self::Rejected => "rejected",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum RewardClaim {
    Granted,
    AlreadyOwned,
    Failed { reason: ClaimFailure },
}

/// Claims `campaign` for the client's wallet; `now` is the unix time in seconds. The second value
/// is the server's detail behind a failure, for the logs.
pub async fn claim_reward(
    client: &SignedClient,
    campaign: &Campaign,
    now: i64,
) -> (RewardClaim, String) {
    let url = format!(
        "{}/api/rewards?campaign_id={}",
        urls::rewards_server(),
        campaign.id
    );
    let mut body = json!({
        "campaign_key": campaign.key,
        "catalyst": catalyst(),
        "beneficiary": client.address(),
    });
    if let Some((target, value)) = campaign.assign {
        body["assign_target"] = target.into();
        body["assign_value"] = value.into();
    }
    match client.request("POST", &url, Some(&body)).await {
        Ok(reply) => interpret(reply.status, &reply.body, now),
        Err(SignedError::Status { status, body }) => interpret(status, &body, now),
        Err(SignedError::NotSignedIn) => failed(ClaimFailure::WalletRequired, "wallet_required"),
        Err(e) => failed(ClaimFailure::Network, format!("server_unreachable:{e}")),
    }
}

/// One `Request Result` per attempt, as 1.x sends it: the campaign, whether the wallet had the item
/// already and the kind of account (`wallet`, `guest` or `upgraded_guest`).
pub fn track_reward_claim(
    campaign: &Campaign,
    result: RewardClaim,
    account: &str,
    duration: Duration,
) {
    let Some(analytics) = analytics() else {
        return;
    };
    let (ok, already_owned, error) = match result {
        RewardClaim::Granted => (true, false, None),
        RewardClaim::AlreadyOwned => (true, true, None),
        RewardClaim::Failed { reason } => (false, false, Some(reason.metrics_name().to_string())),
    };
    analytics.queue_event(SegmentEvent::RequestResult(SegmentEventRequestResult {
        context: "reward_claim".into(),
        endpoint: format!("{}/api/rewards", urls::rewards_server()),
        method: "POST".into(),
        ok,
        status: None,
        error,
        duration_ms: duration.as_millis().min(u32::MAX as u128) as u32,
        extra_properties: Some(
            json!({
                "campaign": campaign.name,
                "already_owned": already_owned,
                "account": account,
            })
            .to_string(),
        ),
    }));
}

/// The rewards server checks the catalyst by origin against the DAO list and then reaches it, so it
/// must be a real peer, never the realm-provider load balancer.
fn catalyst() -> &'static str {
    realm::DAO_SERVERS[0].trim_end_matches('/')
}

fn failed(reason: ClaimFailure, detail: impl Into<String>) -> (RewardClaim, String) {
    (RewardClaim::Failed { reason }, detail.into())
}

/// The server answers JSON whatever the status; `ok: false` carries its code.
fn interpret(status: u16, text: &str, now: i64) -> (RewardClaim, String) {
    let Ok(Value::Object(json)) = serde_json::from_str::<Value>(text) else {
        return failed(
            ClaimFailure::ServerError,
            format!("invalid_response:{status}:{text}"),
        );
    };
    let code = json.get("code").and_then(Value::as_str).unwrap_or_default();
    if json.get("ok") == Some(&Value::Bool(false)) {
        return match code {
            "already_claimed" | "user_already_claimed" => {
                (RewardClaim::AlreadyOwned, String::new())
            }
            "bad_request" => failed(ClaimFailure::Rejected, format!("rejected:{code}")),
            "" if json.contains_key("error") => failed(
                ClaimFailure::Rejected,
                format!("rejected:{}", json["error"]),
            ),
            _ => failed(reason_for_code(code), code),
        };
    }
    if !(200..300).contains(&status) {
        return failed(ClaimFailure::ServerError, format!("http_{status}:{text}"));
    }
    let Some(item) = json
        .get("data")
        .and_then(Value::as_array)
        .and_then(|data| data.first())
    else {
        return failed(ClaimFailure::NothingGranted, format!("empty_data:{text}"));
    };
    let assigned_at = item
        .get("assigned_at")
        .and_then(Value::as_str)
        .and_then(unix_seconds);
    match assigned_at {
        Some(at) if at > 0 && at < now - ALREADY_OWNED_AFTER_SECONDS => {
            (RewardClaim::AlreadyOwned, String::new())
        }
        _ => (RewardClaim::Granted, String::new()),
    }
}

/// `2026-01-02T03:04:05.678Z` as unix seconds, read as UTC without the fraction.
fn unix_seconds(iso: &str) -> Option<i64> {
    let seconds = iso.get(..19)?;
    chrono::NaiveDateTime::parse_from_str(seconds, "%Y-%m-%dT%H:%M:%S")
        .ok()
        .map(|time| time.and_utc().timestamp())
}

fn reason_for_code(code: &str) -> ClaimFailure {
    match code {
        "campaign_key_uninitiated"
        | "campaign_disabled"
        | "campaign_finished"
        | "campaign_not_found"
        | "campaign_key_not_found"
        | "campaign_not_owner" => ClaimFailure::NotAvailable,
        "supply_reached" | "out_of_stock" => ClaimFailure::OutOfStock,
        "catalyst_invalid"
        | "catalyst_unreachable"
        | "user_address_not_connected"
        | "user_address_position" => ClaimFailure::SessionUnverified,
        _ => ClaimFailure::Unknown,
    }
}

#[cfg(test)]
mod tests {
    use super::super::signed::{testing::*, Reply};
    use super::*;

    const NOW: i64 = 1_800_000_000;

    fn pet() -> &'static Campaign {
        reward_campaign("MobilePet").unwrap()
    }

    async fn answer(status: u16, body: &str) -> RewardClaim {
        let mock = Mock::answering(vec![Ok(Reply {
            status,
            body: body.to_owned(),
        })]);
        claim_reward(&client(&mock), pet(), NOW).await.0
    }

    fn assigned(seconds_ago: i64) -> String {
        let at = chrono::DateTime::from_timestamp(NOW - seconds_ago, 0).unwrap();
        format!(
            r#"{{"ok":true,"data":[{{"assigned_at":"{}"}}]}}"#,
            at.format("%Y-%m-%dT%H:%M:%S%.3fZ")
        )
    }

    fn failure(reason: ClaimFailure) -> RewardClaim {
        RewardClaim::Failed { reason }
    }

    #[tokio::test]
    async fn the_claim_is_a_signed_post_of_the_campaign_for_the_wallet() {
        let mock = Mock::ok(&assigned(1));
        let (result, _) = claim_reward(&client(&mock), pet(), NOW).await;
        assert_eq!(result, RewardClaim::Granted);

        let sent = mock.only_sent();
        assert_eq!(sent.method, "POST");
        assert_eq!(
            sent.url,
            "https://rewards.decentraland.org/api/rewards?campaign_id=fcfd9412-38f7-4b44-92f6-17a0f10ae53b"
        );
        let body: Value = serde_json::from_str(sent.body.as_deref().unwrap()).unwrap();
        assert_eq!(body["campaign_key"], pet().key);
        assert_eq!(body["catalyst"], "https://peer-ec1.decentraland.org");
        assert_eq!(
            body["beneficiary"],
            "0xabc0000000000000000000000000000000000001"
        );
        assert!(body.get("assign_target").is_none());
        assert_eq!(sent.header("x-identity-metadata"), sent.body.as_deref());
    }

    #[tokio::test]
    async fn an_old_assignment_or_an_already_claimed_code_is_an_item_already_owned() {
        assert_eq!(answer(200, &assigned(30)).await, RewardClaim::Granted);
        assert_eq!(answer(200, &assigned(600)).await, RewardClaim::AlreadyOwned);
        assert_eq!(
            answer(400, r#"{"ok":false,"code":"already_claimed"}"#).await,
            RewardClaim::AlreadyOwned
        );
        assert_eq!(
            answer(400, r#"{"ok":false,"code":"user_already_claimed"}"#).await,
            RewardClaim::AlreadyOwned
        );
        assert_eq!(
            answer(200, r#"{"ok":true,"data":[{"assigned_at":"garbage"}]}"#).await,
            RewardClaim::Granted
        );
    }

    #[tokio::test]
    async fn server_codes_map_to_their_reason() {
        for (code, reason) in [
            ("campaign_disabled", ClaimFailure::NotAvailable),
            ("campaign_finished", ClaimFailure::NotAvailable),
            ("campaign_key_not_found", ClaimFailure::NotAvailable),
            ("supply_reached", ClaimFailure::OutOfStock),
            ("out_of_stock", ClaimFailure::OutOfStock),
            (
                "user_address_not_connected",
                ClaimFailure::SessionUnverified,
            ),
            ("catalyst_unreachable", ClaimFailure::SessionUnverified),
            ("bad_request", ClaimFailure::Rejected),
            ("something_new", ClaimFailure::Unknown),
        ] {
            let body = format!(r#"{{"ok":false,"code":"{code}"}}"#);
            assert_eq!(answer(400, &body).await, failure(reason), "{code}");
        }
        assert_eq!(
            answer(400, r#"{"ok":false,"error":"Missing parameters"}"#).await,
            failure(ClaimFailure::Rejected)
        );
    }

    #[tokio::test]
    async fn bad_answers_and_no_answer_are_told_apart() {
        assert_eq!(
            answer(200, r#"{"ok":true,"data":[]}"#).await,
            failure(ClaimFailure::NothingGranted)
        );
        assert_eq!(
            answer(502, "<html>Bad gateway</html>").await,
            failure(ClaimFailure::ServerError)
        );
        assert_eq!(
            answer(500, r#"{"message":"boom"}"#).await,
            failure(ClaimFailure::ServerError)
        );

        let offline = Mock::answering(vec![Err("connection refused".into())]);
        let (result, detail) = claim_reward(&client(&offline), pet(), NOW).await;
        assert_eq!(result, failure(ClaimFailure::Network));
        assert!(detail.contains("connection refused"));
    }
}
