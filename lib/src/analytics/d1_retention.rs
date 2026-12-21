//! Next-day return (`d1_retained`, #3631): the date rule, kept free of Godot so it is testable.

use chrono::{DateTime, Duration, NaiveDate, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};

use super::data_definition::SegmentEventD1Retained;

const LOCAL_DATE_FORMAT: &str = "%Y-%m-%d";

/// The persisted `d1_*` keys of ConfigData.
pub struct D1State {
    pub first_open_local_date: String,
    pub first_open_utc_offset_minutes: i32,
    pub first_open_at: String,
    pub sent: bool,
    pub ineligible: bool,
}

/// What one app open does to the state.
#[derive(Debug, PartialEq)]
pub enum D1Step {
    /// Same day as the first open, or the clock is behind it: ask again on the next open.
    Wait,
    /// The first open of a fresh install.
    StampFirstOpen {
        local_date: String,
        utc_offset_minutes: i32,
        at: String,
    },
    /// Never fires: the install predates the feature, or its first return came on D+2 or later.
    MarkIneligible,
    /// First open on the local day after the first open.
    Fire(SegmentEventD1Retained),
}

/// A fired `d1_retained_client` kept on disk until Segment accepts it, so a later launch re-sends
/// the same message id and Segment drops the copy if the first send did land.
#[derive(Serialize, Deserialize)]
pub struct PendingD1Retained {
    pub message_id: String,
    // RFC 3339; the event's original `timestamp`.
    pub created_at: String,
    pub event: SegmentEventD1Retained,
}

/// `existing_install`: the settings file already had content when this process started, so an
/// empty first-open date means the install predates the feature rather than being new.
pub fn next_step(
    state: &D1State,
    existing_install: bool,
    now: DateTime<Utc>,
    utc_offset_minutes: i32,
    start_kind: &str,
) -> D1Step {
    if state.sent || state.ineligible {
        return D1Step::Wait;
    }
    let local_today = local_date(now, utc_offset_minutes);
    if state.first_open_local_date.is_empty() {
        if existing_install {
            return D1Step::MarkIneligible;
        }
        return D1Step::StampFirstOpen {
            local_date: local_today.format(LOCAL_DATE_FORMAT).to_string(),
            utc_offset_minutes,
            at: now.to_rfc3339_opts(SecondsFormat::Millis, true),
        };
    }

    // A value this build cannot read was not written by it; never guess a date from it.
    let (Ok(first_date), Ok(first_at)) = (
        NaiveDate::parse_from_str(&state.first_open_local_date, LOCAL_DATE_FORMAT),
        DateTime::parse_from_rfc3339(&state.first_open_at),
    ) else {
        return D1Step::MarkIneligible;
    };

    let days = (local_today - first_date).num_days();
    if days <= 0 {
        return D1Step::Wait;
    }
    if days > 1 {
        return D1Step::MarkIneligible;
    }

    let seconds = (now - first_at.with_timezone(&Utc)).num_seconds();
    D1Step::Fire(SegmentEventD1Retained {
        first_open_local_date: state.first_open_local_date.clone(),
        return_local_date: local_today.format(LOCAL_DATE_FORMAT).to_string(),
        first_open_utc_offset_minutes: state.first_open_utc_offset_minutes,
        return_utc_offset_minutes: utc_offset_minutes,
        hours_since_first_open: (seconds as f64 / 360.0).round() / 10.0,
        first_open_at: state.first_open_at.clone(),
        start_kind: start_kind.to_string(),
    })
}

/// Calendar date of the device wall clock, `local = utc + offset`.
fn local_date(now: DateTime<Utc>, utc_offset_minutes: i32) -> NaiveDate {
    (now + Duration::minutes(utc_offset_minutes.into())).date_naive()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(rfc3339: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(rfc3339)
            .unwrap()
            .with_timezone(&Utc)
    }

    /// First open 2026-12-17 22:00 in Buenos Aires (-180), i.e. 2026-12-18 01:00 UTC.
    fn first_open() -> D1State {
        D1State {
            first_open_local_date: "2026-12-17".into(),
            first_open_utc_offset_minutes: -180,
            first_open_at: "2026-12-18T01:00:00.000Z".into(),
            sent: false,
            ineligible: false,
        }
    }

    fn fired(step: D1Step) -> SegmentEventD1Retained {
        match step {
            D1Step::Fire(event) => event,
            other => panic!("expected Fire, got {other:?}"),
        }
    }

    #[test]
    fn fresh_install_stamps_the_local_date_not_the_utc_one() {
        let empty = D1State {
            first_open_local_date: String::new(),
            first_open_utc_offset_minutes: 0,
            first_open_at: String::new(),
            sent: false,
            ineligible: false,
        };
        let step = next_step(&empty, false, at("2026-12-18T01:00:00Z"), -180, "cold");
        assert_eq!(
            step,
            D1Step::StampFirstOpen {
                local_date: "2026-12-17".into(),
                utc_offset_minutes: -180,
                at: "2026-12-18T01:00:00.000Z".into(),
            }
        );
    }

    #[test]
    fn existing_install_without_a_first_open_is_ineligible() {
        let empty = D1State {
            first_open_local_date: String::new(),
            ..first_open()
        };
        let step = next_step(&empty, true, at("2026-12-18T01:00:00Z"), -180, "cold");
        assert_eq!(step, D1Step::MarkIneligible);
    }

    #[test]
    fn same_local_day_waits() {
        // 23:59 local on the first-open day.
        let step = next_step(
            &first_open(),
            false,
            at("2026-12-18T02:59:00Z"),
            -180,
            "warm",
        );
        assert_eq!(step, D1Step::Wait);
    }

    #[test]
    fn next_local_day_fires_with_the_contract_properties() {
        // 2026-12-18 21:24 local, 23.4 h after the first open.
        let event = fired(next_step(
            &first_open(),
            false,
            at("2026-12-19T00:24:00Z"),
            -180,
            "cold",
        ));
        assert_eq!(event.first_open_local_date, "2026-12-17");
        assert_eq!(event.return_local_date, "2026-12-18");
        assert_eq!(event.first_open_utc_offset_minutes, -180);
        assert_eq!(event.return_utc_offset_minutes, -180);
        assert_eq!(event.hours_since_first_open, 23.4);
        assert_eq!(event.first_open_at, "2026-12-18T01:00:00.000Z");
        assert_eq!(event.start_kind, "cold");
    }

    #[test]
    fn first_open_just_past_midnight_fires_even_after_a_short_gap() {
        // A session left running past midnight: the next open at 00:05 local counts.
        let event = fired(next_step(
            &first_open(),
            false,
            at("2026-12-18T03:05:00Z"),
            -180,
            "warm",
        ));
        assert_eq!(event.return_local_date, "2026-12-18");
        assert_eq!(event.hours_since_first_open, 2.1);
        assert_eq!(event.start_kind, "warm");
    }

    #[test]
    fn first_return_two_days_later_never_fires() {
        let step = next_step(
            &first_open(),
            false,
            at("2026-12-20T12:00:00Z"),
            -180,
            "cold",
        );
        assert_eq!(step, D1Step::MarkIneligible);
    }

    #[test]
    fn clock_moved_backwards_waits_and_keeps_the_first_open() {
        let step = next_step(
            &first_open(),
            false,
            at("2026-12-10T12:00:00Z"),
            -180,
            "cold",
        );
        assert_eq!(step, D1Step::Wait);
    }

    #[test]
    fn time_zone_change_reads_the_return_date_in_the_new_zone() {
        // Flew to Tokyo (+540): 2026-12-18 10:00 local there is the day after the first open.
        let event = fired(next_step(
            &first_open(),
            false,
            at("2026-12-18T01:00:00Z"),
            540,
            "cold",
        ));
        assert_eq!(event.return_local_date, "2026-12-18");
        assert_eq!(event.first_open_utc_offset_minutes, -180);
        assert_eq!(event.return_utc_offset_minutes, 540);
        assert_eq!(event.hours_since_first_open, 0.0);

        // Flew to Honolulu (-600): still 2026-12-17 there, the first-open day.
        let step = next_step(
            &first_open(),
            false,
            at("2026-12-18T09:00:00Z"),
            -600,
            "cold",
        );
        assert_eq!(step, D1Step::Wait);
    }

    #[test]
    fn already_sent_or_ineligible_never_fires_again() {
        let next_day = at("2026-12-19T00:24:00Z");
        let sent = D1State {
            sent: true,
            ..first_open()
        };
        assert_eq!(
            next_step(&sent, false, next_day, -180, "cold"),
            D1Step::Wait
        );
        let ineligible = D1State {
            ineligible: true,
            ..first_open()
        };
        assert_eq!(
            next_step(&ineligible, false, next_day, -180, "cold"),
            D1Step::Wait
        );
    }

    #[test]
    fn unreadable_first_open_is_ineligible() {
        let corrupt = D1State {
            first_open_at: "yesterday".into(),
            ..first_open()
        };
        let step = next_step(&corrupt, false, at("2026-12-19T00:24:00Z"), -180, "cold");
        assert_eq!(step, D1Step::MarkIneligible);
    }
}
