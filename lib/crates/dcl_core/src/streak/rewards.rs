//! The streak's two wearables, claimed like any other campaign (`places::claim_reward`).

use super::{CHECKPOINT_DAY, FINAL_DAY};
use crate::places::Campaign;

const COLLECTION: &str = "0x1deef521ef44172a0dfdce268e30751f05510ca8";

/// "Mobile Login Jacket", token 1 of the collection.
static LOGIN_STREAK_D3: Campaign = Campaign {
    name: "LoginStreakD3",
    id: "4237615f-99b6-46a0-8816-b2073a4f2780",
    key:
        "g8k3ewmNR5mxNWqW2ELAQkI3YV+ZtkagiBayBzpPJ4A=.Yp941hk9ViLVjnIhQ+lsI9Ro2Z4qCZwOFC1LQzKz1rw=",
    assign: Some((COLLECTION, "1")),
};

/// "Mobile Login Helmet", token 0 of the same collection.
static LOGIN_STREAK_D7: Campaign = Campaign {
    name: "LoginStreakD7",
    id: "ec79d7a9-566e-4acc-8c48-40bf5390788b",
    key:
        "vseXLBe9SjyLN5QqHgShjex516lWbkrMjEhAv1OQeIs=.kguLt2+PLXHlMyA0avLtUnGtnJkeJ3ZqzwxYTguokpU=",
    assign: Some((COLLECTION, "0")),
};

pub fn campaign_for(day: u32) -> Option<&'static Campaign> {
    match day {
        CHECKPOINT_DAY => Some(&LOGIN_STREAK_D3),
        FINAL_DAY => Some(&LOGIN_STREAK_D7),
        _ => None,
    }
}

/// The wearable a reward day grants, for its thumbnail.
pub fn reward_urn(day: u32) -> &'static str {
    match day {
        CHECKPOINT_DAY => {
            "urn:decentraland:matic:collections-v2:0x1deef521ef44172a0dfdce268e30751f05510ca8:1"
        }
        _ => "urn:decentraland:matic:collections-v2:0x1deef521ef44172a0dfdce268e30751f05510ca8:0",
    }
}
