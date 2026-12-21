//! `d1_retained` (#3631, #3633): once per install, the first app open on the local calendar day
//! after the first launch. Decided at the moments `App Opened` reports and kept in the settings
//! under the names 1.x writes, so an update from 1.x neither loses nor repeats it. A fired event
//! is stored as its Segment batch item and shipped once the EULA is accepted: a kill or an
//! offline phone only delays it.

use std::{
    cmp::Ordering as DateOrder,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

use chrono::{DateTime, Days, FixedOffset, Local, NaiveDate, SecondsFormat, Utc};
use serde::Deserialize;

use super::{
    data_definition::{SegmentEvent, SegmentEventAppOpened, SegmentEventD1Retained},
    service::Analytics,
};
use crate::{
    platform::MarketingHost,
    settings::{SettingKey, SettingValue, Settings},
    Core,
};

/// The Firebase event, the ad networks' conversion name; the Segment one is `d1_retained_client`.
pub const FIREBASE_EVENT: &str = "d1_retained";
/// 1.x's settings file: an install that has one was not born on 2.0.
const LEGACY_SETTINGS: &str = "settings.cfg";
/// After a failed send, the wait before the next try.
const RETRY_AFTER: Duration = Duration::from_secs(60);
const DATE_FORMAT: &str = "%Y-%m-%d";

static SENDING: AtomicBool = AtomicBool::new(false);

/// What each install keeps.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct D1State {
    pub first_open_local_date: String,
    pub first_open_utc_offset_minutes: i32,
    pub first_open_at: String,
    pub sent: bool,
    pub ineligible: bool,
}

#[derive(Debug, PartialEq)]
pub enum Decision {
    /// Same day, a clock that went back, or already settled.
    Nothing,
    /// The first launch of a fresh install.
    FirstOpen(D1State),
    /// An install that predates the feature, or whose first return came on day 2 or later.
    Ineligible,
    /// The next-day return.
    Retained(SegmentEventD1Retained),
}

/// A `d1_retained` 1.x fired and Segment had not confirmed (`d1_retained_pending`).
#[derive(Deserialize)]
struct LegacyPending {
    message_id: String,
    created_at: String,
    event: SegmentEventD1Retained,
}

/// The decision for an app open at `now`, in the device time zone of that moment.
/// `fresh_install` only counts while nothing is stored.
pub fn decide(
    state: &D1State,
    fresh_install: bool,
    now: DateTime<FixedOffset>,
    start_kind: &str,
) -> Decision {
    if state.sent || state.ineligible {
        return Decision::Nothing;
    }
    let offset_minutes = now.offset().local_minus_utc() / 60;
    let today = now.date_naive();
    if state.first_open_local_date.is_empty() {
        if !fresh_install {
            return Decision::Ineligible;
        }
        return Decision::FirstOpen(D1State {
            first_open_local_date: today.format(DATE_FORMAT).to_string(),
            first_open_utc_offset_minutes: offset_minutes,
            first_open_at: now
                .with_timezone(&Utc)
                .to_rfc3339_opts(SecondsFormat::Millis, true),
            sent: false,
            ineligible: false,
        });
    }
    // A first open this build cannot read is never guessed again.
    let (Ok(first), Ok(first_at)) = (
        NaiveDate::parse_from_str(&state.first_open_local_date, DATE_FORMAT),
        DateTime::parse_from_rfc3339(&state.first_open_at),
    ) else {
        return Decision::Ineligible;
    };
    let Some(next_day) = first.checked_add_days(Days::new(1)) else {
        return Decision::Ineligible;
    };
    match today.cmp(&next_day) {
        DateOrder::Less => Decision::Nothing,
        DateOrder::Greater => Decision::Ineligible,
        DateOrder::Equal => Decision::Retained(SegmentEventD1Retained {
            first_open_local_date: state.first_open_local_date.clone(),
            return_local_date: today.format(DATE_FORMAT).to_string(),
            first_open_utc_offset_minutes: state.first_open_utc_offset_minutes,
            return_utc_offset_minutes: offset_minutes,
            hours_since_first_open: (now.signed_duration_since(first_at).num_seconds() as f64
                / 360.0)
                .round()
                / 10.0,
            first_open_at: state.first_open_at.clone(),
            start_kind: start_kind.to_string(),
        }),
    }
}

/// No earlier 2.0 launch (`App Opened` names no previous session) and no 1.x settings file.
pub fn fresh_install(data_dir: &Path, prev_session_id: &str) -> bool {
    prev_session_id.is_empty() && !data_dir.join(LEGACY_SETTINGS).exists()
}

/// At every `App Opened`: decides and stores.
pub fn app_opened(core: &Core, opened: &SegmentEventAppOpened) {
    let Some(analytics) = super::global::analytics() else {
        return;
    };
    record(
        crate::settings::global(core.data_dir()),
        analytics,
        fresh_install(core.data_dir(), &opened.prev_session_id),
        Local::now().fixed_offset(),
        &opened.start_kind,
    );
}

/// Stores the decision. A next-day return is stored as its Segment item and marked sent in the
/// same save.
pub fn record(
    settings: &Settings,
    analytics: &Analytics,
    fresh_install: bool,
    now: DateTime<FixedOffset>,
    start_kind: &str,
) {
    adopt_1x_pending(settings, analytics);
    match decide(&load(settings), fresh_install, now, start_kind) {
        Decision::Nothing => {}
        Decision::FirstOpen(state) => {
            tracing::info!("d1 retained: first open {}", state.first_open_local_date);
            store(
                settings,
                vec![
                    (
                        SettingKey::D1FirstOpenLocalDate,
                        SettingValue::Text(state.first_open_local_date),
                    ),
                    (
                        SettingKey::D1FirstOpenUtcOffsetMinutes,
                        SettingValue::Int(state.first_open_utc_offset_minutes.into()),
                    ),
                    (
                        SettingKey::D1FirstOpenAt,
                        SettingValue::Text(state.first_open_at),
                    ),
                ],
            );
        }
        Decision::Ineligible => {
            tracing::info!("d1 retained: this install never sends it");
            store(
                settings,
                vec![(SettingKey::D1Ineligible, SettingValue::Bool(true))],
            );
        }
        Decision::Retained(event) => {
            tracing::info!(
                "d1 retained: next-day return on {}",
                event.return_local_date
            );
            let Some(item) = analytics.batch_item(
                SegmentEvent::D1Retained(event),
                now.with_timezone(&Utc),
                uuid::Uuid::new_v4().to_string(),
            ) else {
                return;
            };
            store(
                settings,
                vec![
                    (SettingKey::D1RetainedSegmentItem, SettingValue::Text(item)),
                    (SettingKey::D1RetainedSent, SettingValue::Bool(true)),
                ],
            );
        }
    }
}

/// Takes over an event 1.x left pending: the install already fired, so it never fires again, and
/// the event goes out with 1.x's message id, which Segment drops if 1.x's send did land.
fn adopt_1x_pending(settings: &Settings, analytics: &Analytics) {
    let pending = text(settings, SettingKey::D1RetainedPending);
    if pending.is_empty() {
        return;
    }
    let item = serde_json::from_str::<LegacyPending>(&pending)
        .inspect_err(|e| tracing::info!("d1 retained: unreadable 1.x pending event: {e}"))
        .ok()
        .and_then(|legacy| {
            let created_at = DateTime::parse_from_rfc3339(&legacy.created_at)
                .map_or_else(|_| Utc::now(), |at| at.with_timezone(&Utc));
            analytics.batch_item(
                SegmentEvent::D1Retained(legacy.event),
                created_at,
                legacy.message_id,
            )
        })
        .unwrap_or_default();
    store(
        settings,
        vec![
            (SettingKey::D1RetainedSegmentItem, SettingValue::Text(item)),
            (
                SettingKey::D1RetainedPending,
                SettingValue::Text(String::new()),
            ),
            (SettingKey::D1RetainedSent, SettingValue::Bool(true)),
        ],
    );
}

/// While the app runs, once the EULA is accepted: logs the Firebase event and ships the stored
/// Segment item, which is cleared only once it went out.
pub fn deliver(core: &'static Core, consent: bool) {
    if !consent {
        return;
    }
    let settings = crate::settings::global(core.data_dir());
    if let Some(marketing) = crate::platform::marketing() {
        log_firebase(settings, marketing.as_ref());
    }
    let item = text(settings, SettingKey::D1RetainedSegmentItem);
    let Some(analytics) = super::global::analytics() else {
        return;
    };
    if item.is_empty() || SENDING.swap(true, Ordering::SeqCst) {
        return;
    }
    core.handle().spawn(async move {
        if !ship(settings, analytics, item).await {
            tokio::time::sleep(RETRY_AFTER).await;
        }
        SENDING.store(false, Ordering::SeqCst);
    });
}

/// Sends the stored item; true once it went out and was cleared. A resend after a kill between
/// the two carries the same message id, which Segment deduplicates.
pub async fn ship(settings: &Settings, analytics: &Analytics, item: String) -> bool {
    if !analytics.send_item(item).await {
        return false;
    }
    store(
        settings,
        vec![(
            SettingKey::D1RetainedSegmentItem,
            SettingValue::Text(String::new()),
        )],
    );
    true
}

/// Logs the Firebase `d1_retained` of an install whose Segment one fired, until Firebase takes it.
pub fn log_firebase(settings: &Settings, marketing: &dyn MarketingHost) {
    if !flag(settings, SettingKey::D1RetainedSent)
        || flag(settings, SettingKey::D1RetainedFirebaseSent)
    {
        return;
    }
    let params = serde_json::json!({
        "first_open_local_date": text(settings, SettingKey::D1FirstOpenLocalDate),
    });
    if marketing.log_event(FIREBASE_EVENT, &params.to_string()) {
        store(
            settings,
            vec![(SettingKey::D1RetainedFirebaseSent, SettingValue::Bool(true))],
        );
    }
}

fn load(settings: &Settings) -> D1State {
    D1State {
        first_open_local_date: text(settings, SettingKey::D1FirstOpenLocalDate),
        first_open_utc_offset_minutes: match settings.get(SettingKey::D1FirstOpenUtcOffsetMinutes) {
            SettingValue::Int(minutes) => i32::try_from(minutes).unwrap_or(0),
            _ => 0,
        },
        first_open_at: text(settings, SettingKey::D1FirstOpenAt),
        sent: flag(settings, SettingKey::D1RetainedSent),
        ineligible: flag(settings, SettingKey::D1Ineligible),
    }
}

fn text(settings: &Settings, key: SettingKey) -> String {
    match settings.get(key) {
        SettingValue::Text(text) => text,
        _ => String::new(),
    }
}

fn flag(settings: &Settings, key: SettingKey) -> bool {
    settings.get(key) == SettingValue::Bool(true)
}

/// Sets every value and writes the file once, with the last.
fn store(settings: &Settings, values: Vec<(SettingKey, SettingValue)>) {
    let last = values.len().saturating_sub(1);
    for (index, (key, value)) in values.into_iter().enumerate() {
        if let Err(error) = settings.set(key, value, index == last) {
            tracing::error!("d1 retained: could not store {}: {error}", key.name());
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use async_trait::async_trait;
    use chrono::TimeZone;
    use serde_json::Value;

    use super::*;
    use crate::analytics::{service::AnalyticsConfig, transport::SegmentTransport};

    /// `hours` east of UTC; Buenos Aires is -3.
    fn at(hours: i32, y: i32, m: u32, d: u32, h: u32, min: u32) -> DateTime<FixedOffset> {
        FixedOffset::east_opt(hours * 3600)
            .unwrap()
            .with_ymd_and_hms(y, m, d, h, min, 0)
            .unwrap()
    }

    fn opened_on(date: &str) -> D1State {
        D1State {
            first_open_local_date: date.into(),
            first_open_utc_offset_minutes: -180,
            first_open_at: format!("{date}T23:30:00.000Z"),
            ..D1State::default()
        }
    }

    fn retained(decision: Decision) -> SegmentEventD1Retained {
        match decision {
            Decision::Retained(event) => event,
            other => panic!("expected Retained, got {other:?}"),
        }
    }

    #[test]
    fn the_first_launch_of_a_fresh_install_keeps_its_local_date_offset_and_time() {
        assert_eq!(
            decide(
                &D1State::default(),
                true,
                at(-3, 2026, 12, 18, 22, 15),
                "cold"
            ),
            Decision::FirstOpen(D1State {
                first_open_local_date: "2026-12-18".into(),
                first_open_utc_offset_minutes: -180,
                first_open_at: "2026-12-19T01:15:00.000Z".into(),
                sent: false,
                ineligible: false,
            }),
            "the local date, not the UTC one"
        );
    }

    #[test]
    fn an_update_with_nothing_stored_never_sends_it() {
        assert_eq!(
            decide(
                &D1State::default(),
                false,
                at(-3, 2026, 12, 18, 10, 0),
                "cold"
            ),
            Decision::Ineligible
        );
    }

    #[test]
    fn opens_on_the_first_day_do_not_count() {
        let state = opened_on("2026-12-18");
        assert_eq!(
            decide(&state, true, at(-3, 2026, 12, 18, 23, 59), "warm"),
            Decision::Nothing
        );
    }

    #[test]
    fn the_first_open_on_the_next_local_day_is_the_return() {
        let state = D1State {
            first_open_at: "2026-12-18T13:00:00.000Z".into(),
            ..opened_on("2026-12-18")
        };
        assert_eq!(
            retained(decide(&state, false, at(-3, 2026, 12, 19, 0, 20), "warm")),
            SegmentEventD1Retained {
                first_open_local_date: "2026-12-18".into(),
                return_local_date: "2026-12-19".into(),
                first_open_utc_offset_minutes: -180,
                return_utc_offset_minutes: -180,
                hours_since_first_open: 14.3,
                first_open_at: "2026-12-18T13:00:00.000Z".into(),
                start_kind: "warm".into(),
            }
        );
    }

    #[test]
    fn a_first_return_two_days_later_never_sends_it() {
        let state = opened_on("2026-12-18");
        assert_eq!(
            decide(&state, false, at(-3, 2026, 12, 20, 9, 0), "cold"),
            Decision::Ineligible
        );
    }

    #[test]
    fn a_clock_moved_back_changes_nothing() {
        let state = opened_on("2026-12-18");
        assert_eq!(
            decide(&state, false, at(-3, 2026, 12, 17, 9, 0), "cold"),
            Decision::Nothing
        );
    }

    #[test]
    fn once_sent_or_ineligible_nothing_more_happens() {
        let sent = D1State {
            sent: true,
            ..opened_on("2026-12-18")
        };
        let ineligible = D1State {
            ineligible: true,
            ..opened_on("2026-12-18")
        };
        for state in [sent, ineligible] {
            assert_eq!(
                decide(&state, true, at(-3, 2026, 12, 19, 9, 0), "cold"),
                Decision::Nothing
            );
        }
    }

    #[test]
    fn the_return_date_is_read_in_the_time_zone_of_that_open() {
        let state = opened_on("2026-12-18");
        let event = retained(decide(&state, false, at(1, 2026, 12, 19, 9, 0), "cold"));
        assert_eq!(event.return_local_date, "2026-12-19");
        assert_eq!(event.return_utc_offset_minutes, 60);
        assert_eq!(event.hours_since_first_open, 8.5);
        // Still the 19th in UTC, already the 20th in Tokyo: day 2 there.
        assert_eq!(
            decide(&state, false, at(9, 2026, 12, 20, 6, 0), "cold"),
            Decision::Ineligible
        );
    }

    #[test]
    fn a_first_open_that_cannot_be_read_is_never_re_derived() {
        for state in [
            opened_on("18/12/2026"),
            D1State {
                first_open_at: "yesterday".into(),
                ..opened_on("2026-12-18")
            },
        ] {
            assert_eq!(
                decide(&state, true, at(0, 2026, 12, 19, 9, 0), "cold"),
                Decision::Ineligible
            );
        }
    }

    #[test]
    fn a_fresh_install_has_no_earlier_session_and_no_1x_settings() {
        let dir = tempfile::tempdir().unwrap();
        assert!(fresh_install(dir.path(), ""));
        assert!(!fresh_install(dir.path(), "previous-session"));
        std::fs::write(dir.path().join("settings.cfg"), "[config]\n").unwrap();
        assert!(!fresh_install(dir.path(), ""));
    }

    #[derive(Default)]
    struct FakeTransport {
        bodies: Mutex<Vec<String>>,
        offline: AtomicBool,
    }

    #[async_trait]
    impl SegmentTransport for FakeTransport {
        async fn send_batch(&self, body: String) -> Result<(), String> {
            if self.offline.load(Ordering::SeqCst) {
                return Err("offline".into());
            }
            self.bodies.lock().unwrap().push(body);
            Ok(())
        }
    }

    fn analytics() -> (Analytics, Arc<FakeTransport>) {
        let transport = Arc::new(FakeTransport::default());
        let analytics = Analytics::new(
            AnalyticsConfig {
                write_key: "key".into(),
                user_id: "install-1".into(),
                session_id: "session-1".into(),
                os_name: "Android".into(),
                renderer_version: "2.0.0".into(),
                utc_offset_minutes: -180,
            },
            transport.clone(),
        );
        (analytics, transport)
    }

    fn item(settings: &Settings) -> Value {
        serde_json::from_str(&text(settings, SettingKey::D1RetainedSegmentItem)).unwrap()
    }

    #[test]
    fn a_fresh_install_returning_next_day_stores_one_item_that_survives_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let (analytics, _) = analytics();
        let settings = Settings::open(dir.path());
        record(
            &settings,
            &analytics,
            true,
            at(-3, 2026, 12, 18, 21, 0),
            "cold",
        );
        record(
            &settings,
            &analytics,
            false,
            at(-3, 2026, 12, 18, 23, 0),
            "warm",
        );
        assert!(text(&settings, SettingKey::D1RetainedSegmentItem).is_empty());

        let settings = Settings::open(dir.path());
        assert_eq!(load(&settings).first_open_local_date, "2026-12-18");
        record(
            &settings,
            &analytics,
            false,
            at(-3, 2026, 12, 19, 8, 0),
            "cold",
        );
        let settings = Settings::open(dir.path());
        assert!(flag(&settings, SettingKey::D1RetainedSent));
        let stored = item(&settings);
        assert_eq!(stored["event"], "d1_retained_client");
        assert_eq!(stored["userId"], "install-1");
        assert_eq!(stored["timestamp"], "2026-12-19T11:00:00.000Z");
        assert_eq!(stored["properties"]["return_local_date"], "2026-12-19");
        assert_eq!(stored["properties"]["start_kind"], "cold");
        assert_eq!(stored["properties"]["hours_since_first_open"], 11.0);
        assert_eq!(stored["properties"]["renderer_version"], "2.0.0");

        record(
            &settings,
            &analytics,
            false,
            at(-3, 2026, 12, 19, 9, 0),
            "warm",
        );
        assert_eq!(item(&settings), stored, "once");
    }

    #[test]
    fn a_1x_install_keeps_its_first_open_and_its_sent_state() {
        let dir = tempfile::tempdir().unwrap();
        let (analytics, _) = analytics();
        std::fs::write(
            dir.path().join("settings.cfg"),
            "[config]\nlocale=\"es\"\nd1_first_open_local_date=\"2026-12-18\"\nd1_first_open_utc_offset_minutes=-180\nd1_first_open_at=\"2026-12-19T01:00:00.000Z\"\nd1_retained_sent=false\nd1_ineligible=false\nd1_retained_pending=\"\"\nd1_retained_tenjin_sent=true\n",
        )
        .unwrap();
        let settings = Settings::open(dir.path());
        let fresh = fresh_install(dir.path(), "");
        record(
            &settings,
            &analytics,
            fresh,
            at(-3, 2026, 12, 18, 23, 0),
            "cold",
        );
        assert!(!flag(&settings, SettingKey::D1Ineligible));
        record(
            &settings,
            &analytics,
            fresh,
            at(-3, 2026, 12, 19, 10, 0),
            "cold",
        );
        let stored = item(&settings);
        assert_eq!(
            stored["properties"]["first_open_at"],
            "2026-12-19T01:00:00.000Z"
        );
        assert_eq!(stored["properties"]["first_open_utc_offset_minutes"], -180);
        assert!(
            flag(
                &Settings::open(dir.path()),
                SettingKey::D1RetainedTenjinSent
            ),
            "kept for the Tenjin port"
        );

        let sent_dir = tempfile::tempdir().unwrap();
        std::fs::write(
            sent_dir.path().join("settings.cfg"),
            "[config]\nd1_first_open_local_date=\"2026-12-18\"\nd1_first_open_at=\"2026-12-18T12:00:00.000Z\"\nd1_retained_sent=true\n",
        )
        .unwrap();
        let settings = Settings::open(sent_dir.path());
        record(
            &settings,
            &analytics,
            false,
            at(-3, 2026, 12, 19, 10, 0),
            "cold",
        );
        assert!(text(&settings, SettingKey::D1RetainedSegmentItem).is_empty());
    }

    #[test]
    fn an_event_1x_left_pending_goes_out_once_with_its_message_id() {
        let dir = tempfile::tempdir().unwrap();
        let (analytics, _) = analytics();
        std::fs::write(
            dir.path().join("settings.cfg"),
            r#"[config]
d1_first_open_local_date="2026-12-18"
d1_first_open_at="2026-12-18T12:00:00.000Z"
d1_retained_sent=false
d1_retained_pending="{\"message_id\":\"1x-message\",\"created_at\":\"2026-12-19T13:00:00.000Z\",\"event\":{\"first_open_local_date\":\"2026-12-18\",\"return_local_date\":\"2026-12-19\",\"first_open_utc_offset_minutes\":-180,\"return_utc_offset_minutes\":-180,\"hours_since_first_open\":25.0,\"first_open_at\":\"2026-12-18T12:00:00.000Z\",\"start_kind\":\"warm\"}}"
"#,
        )
        .unwrap();
        let settings = Settings::open(dir.path());
        record(
            &settings,
            &analytics,
            false,
            at(-3, 2026, 12, 19, 11, 0),
            "cold",
        );
        let stored = item(&settings);
        assert_eq!(stored["messageId"], "1x-message");
        assert_eq!(stored["timestamp"], "2026-12-19T13:00:00.000Z");
        assert_eq!(stored["event"], "d1_retained_client");
        assert_eq!(stored["properties"]["start_kind"], "warm");
        assert_eq!(stored["properties"]["hours_since_first_open"], 25.0);
        assert!(flag(&settings, SettingKey::D1RetainedSent));
        assert!(text(&settings, SettingKey::D1RetainedPending).is_empty());

        record(
            &settings,
            &analytics,
            false,
            at(-3, 2026, 12, 19, 12, 0),
            "warm",
        );
        assert_eq!(item(&settings), stored, "never fires again");
    }

    #[test]
    fn an_unreadable_1x_pending_event_still_counts_as_fired() {
        let dir = tempfile::tempdir().unwrap();
        let (analytics, _) = analytics();
        std::fs::write(
            dir.path().join("settings.cfg"),
            "[config]\nd1_first_open_local_date=\"2026-12-18\"\nd1_first_open_at=\"2026-12-18T12:00:00.000Z\"\nd1_retained_pending=\"{torn\"\n",
        )
        .unwrap();
        let settings = Settings::open(dir.path());
        record(
            &settings,
            &analytics,
            false,
            at(-3, 2026, 12, 19, 11, 0),
            "cold",
        );
        assert!(flag(&settings, SettingKey::D1RetainedSent));
        assert!(text(&settings, SettingKey::D1RetainedSegmentItem).is_empty());
        assert!(text(&settings, SettingKey::D1RetainedPending).is_empty());
    }

    #[test]
    fn a_1x_install_from_before_the_feature_never_sends_it() {
        let dir = tempfile::tempdir().unwrap();
        let (analytics, _) = analytics();
        std::fs::write(dir.path().join("settings.cfg"), "[config]\nlocale=\"es\"\n").unwrap();
        let settings = Settings::open(dir.path());
        let fresh = fresh_install(dir.path(), "");
        record(
            &settings,
            &analytics,
            fresh,
            at(0, 2026, 12, 18, 9, 0),
            "cold",
        );
        record(
            &settings,
            &analytics,
            fresh,
            at(0, 2026, 12, 19, 9, 0),
            "cold",
        );
        assert!(flag(&settings, SettingKey::D1Ineligible));
        assert!(!flag(&settings, SettingKey::D1RetainedSent));
    }

    #[tokio::test]
    async fn the_item_is_cleared_only_once_it_went_out() {
        let dir = tempfile::tempdir().unwrap();
        let (analytics, transport) = analytics();
        let settings = Settings::open(dir.path());
        record(
            &settings,
            &analytics,
            true,
            at(0, 2026, 12, 18, 9, 0),
            "cold",
        );
        record(
            &settings,
            &analytics,
            false,
            at(0, 2026, 12, 19, 9, 0),
            "cold",
        );
        let stored = text(&settings, SettingKey::D1RetainedSegmentItem);

        transport.offline.store(true, Ordering::SeqCst);
        assert!(!ship(&settings, &analytics, stored.clone()).await);
        assert_eq!(text(&settings, SettingKey::D1RetainedSegmentItem), stored);

        transport.offline.store(false, Ordering::SeqCst);
        assert!(ship(&settings, &analytics, stored.clone()).await);
        assert!(text(&settings, SettingKey::D1RetainedSegmentItem).is_empty());
        assert!(text(
            &Settings::open(dir.path()),
            SettingKey::D1RetainedSegmentItem
        )
        .is_empty());

        let bodies = transport.bodies.lock().unwrap();
        assert_eq!(bodies.len(), 1);
        let body: Value = serde_json::from_str(&bodies[0]).unwrap();
        let original: Value = serde_json::from_str(&stored).unwrap();
        assert_eq!(body["writeKey"], "key");
        assert_eq!(body["batch"][0], original);
    }

    #[derive(Default)]
    struct FakeFirebase {
        ready: AtomicBool,
        logged: Mutex<Vec<(String, String)>>,
    }

    impl MarketingHost for FakeFirebase {
        fn app_instance_id(&self) -> String {
            String::new()
        }
        fn set_user_id(&self, _: &str) {}
        fn set_user_property(&self, _: &str, _: &str) {}
        fn log_event(&self, name: &str, params_json: &str) -> bool {
            if !self.ready.load(Ordering::SeqCst) {
                return false;
            }
            self.logged
                .lock()
                .unwrap()
                .push((name.into(), params_json.into()));
            true
        }
        fn install_referrer(&self) -> String {
            String::new()
        }
        fn deferred_deep_link(&self) -> String {
            String::new()
        }
    }

    #[test]
    fn firebase_gets_it_once_segment_fired_and_it_is_ready_and_only_once() {
        let dir = tempfile::tempdir().unwrap();
        let (analytics, _) = analytics();
        let settings = Settings::open(dir.path());
        let firebase = FakeFirebase {
            ready: AtomicBool::new(true),
            ..FakeFirebase::default()
        };
        record(
            &settings,
            &analytics,
            true,
            at(0, 2026, 12, 18, 9, 0),
            "cold",
        );
        log_firebase(&settings, &firebase);
        assert!(firebase.logged.lock().unwrap().is_empty(), "not fired yet");

        record(
            &settings,
            &analytics,
            false,
            at(0, 2026, 12, 19, 9, 0),
            "cold",
        );
        firebase.ready.store(false, Ordering::SeqCst);
        log_firebase(&settings, &firebase);
        assert!(
            !flag(&settings, SettingKey::D1RetainedFirebaseSent),
            "not ready"
        );

        firebase.ready.store(true, Ordering::SeqCst);
        log_firebase(&settings, &firebase);
        log_firebase(&Settings::open(dir.path()), &firebase);
        assert_eq!(
            *firebase.logged.lock().unwrap(),
            vec![(
                "d1_retained".to_string(),
                r#"{"first_open_local_date":"2026-12-18"}"#.to_string()
            )]
        );
    }

    #[test]
    fn firebase_already_told_on_1x_is_not_told_again() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("settings.cfg"),
            "[config]\nd1_first_open_local_date=\"2026-12-18\"\nd1_retained_sent=true\nd1_retained_firebase_sent=true\n",
        )
        .unwrap();
        let firebase = FakeFirebase {
            ready: AtomicBool::new(true),
            ..FakeFirebase::default()
        };
        log_firebase(&Settings::open(dir.path()), &firebase);
        assert!(firebase.logged.lock().unwrap().is_empty());
    }
}
