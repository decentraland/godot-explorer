//! How good the connection is, and when the player should hear about it.
//!
//! Two layers. Health is a truthful 0..1 score driven only by ping outcomes: a failure lowers it
//! (a hang more than a quick refusal), a success raises it (a slow one heals less), and separate
//! enter and exit thresholds keep a single lucky ping from flapping the state. A ping that hangs
//! while downloads keep receiving bytes is a slow link, not a lost one: it can make the connection
//! poor, never lost. Feedback decides when to show the toast and the dialog: the toast warns of a
//! poor connection, the dialog of a lost one only. "Retry" only snoozes the dialog (it reconnects
//! nothing), with a quiet window that backs off on each retry and relaxes during calm; leaving
//! lost dismisses it for good.

use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};

use crate::analytics::session::monotonic_ms;

pub const FAST_POLL_SECS: f64 = 0.5;
pub const SLOW_POLL_SECS: f64 = 10.0;
pub const REQUEST_TIMEOUT_SECS: f64 = 3.0;

const HEALTH_W_FAIL: f64 = 0.23;
const HEALTH_W_TIMEOUT: f64 = 0.26;
const HEALTH_W_OK: f64 = 0.34;

const BAND_POOR_ENTER: f64 = 0.55;
const BAND_POOR_EXIT: f64 = 0.65;
const BAND_LOST_ENTER: f64 = 0.25;
const BAND_LOST_EXIT: f64 = 0.45;
/// Where bytes arriving hold the score: poor, and more than one timed-out probe above lost.
const SLOW_FLOOR: f64 = 0.53;
const _: () = assert!(
    BAND_LOST_ENTER + HEALTH_W_TIMEOUT < SLOW_FLOOR && SLOW_FLOOR < BAND_POOR_ENTER,
    "one timeout from the slow floor must not reach lost"
);

const SNOOZE_BASE: f64 = 10.0;
const SNOOZE_GROWTH: f64 = 2.0;
const SNOOZE_MAX: f64 = 120.0;
const SNOOZE_DECAY_HALFLIFE: f64 = 45.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum Quality {
    Good,
    Poor,
    Lost,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Sample {
    Ok {
        latency_secs: f64,
    },
    Failed,
    TimedOut,
    /// No reply in time, but bytes arrived from the network while waiting for it.
    Slow,
}

/// When bytes last arrived from the network: `monotonic_ms() + 1`, 0 before any did.
static LAST_TRAFFIC: AtomicU64 = AtomicU64::new(0);

/// A download received bytes: the network is there, however slow.
pub fn note_traffic() {
    LAST_TRAFFIC.store(monotonic_ms() + 1, Ordering::Relaxed);
}

/// Whether bytes arrived at or after `since_ms` (a `monotonic_ms` reading).
pub fn traffic_since(since_ms: u64) -> bool {
    LAST_TRAFFIC.load(Ordering::Relaxed) > since_ms
}

/// What a sample changed, for the shell to show.
#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct Report {
    pub quality: Quality,
    /// Degrading from good to poor: the toast.
    pub toast: bool,
    /// Lost and not snoozed: the dialog.
    pub alarm: bool,
    /// Out of lost, or back to good from poor: the dialog goes away for good and what failed
    /// meanwhile is fetched again.
    pub restored: bool,
    pub next_poll_ms: u64,
}

struct Inner {
    health: f64,
    quality: Quality,
    snooze_until: f64,
    snooze_next: f64,
    snooze_updated: f64,
}

pub struct Monitor(Mutex<Inner>);

impl Default for Monitor {
    fn default() -> Self {
        Self(Mutex::new(Inner {
            health: 1.0,
            quality: Quality::Good,
            snooze_until: 0.0,
            snooze_next: SNOOZE_BASE,
            snooze_updated: 0.0,
        }))
    }
}

fn classify(current: Quality, health: f64) -> Quality {
    match current {
        Quality::Lost => {
            if health >= BAND_LOST_EXIT {
                if health >= BAND_POOR_EXIT {
                    Quality::Good
                } else {
                    Quality::Poor
                }
            } else {
                Quality::Lost
            }
        }
        Quality::Poor => {
            if health < BAND_LOST_ENTER {
                Quality::Lost
            } else if health >= BAND_POOR_EXIT {
                Quality::Good
            } else {
                Quality::Poor
            }
        }
        Quality::Good => {
            if health < BAND_LOST_ENTER {
                Quality::Lost
            } else if health < BAND_POOR_ENTER {
                Quality::Poor
            } else {
                Quality::Good
            }
        }
    }
}

impl Monitor {
    fn inner(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn is_good(&self) -> bool {
        self.inner().quality == Quality::Good
    }

    /// A realm change settles: start from a clean slate.
    pub fn reset(&self) {
        let mut inner = self.inner();
        inner.health = 1.0;
        inner.quality = Quality::Good;
    }

    /// `now` is seconds on a clock that only moves forward.
    pub fn observe(&self, sample: Sample, now: f64) -> Report {
        let mut inner = self.inner();
        let before = inner.quality;
        match sample {
            Sample::Failed => inner.health -= HEALTH_W_FAIL,
            Sample::TimedOut => inner.health -= HEALTH_W_TIMEOUT,
            // Bytes are arriving: at worst poor, and out of lost.
            Sample::Slow => inner.health = (inner.health - HEALTH_W_TIMEOUT).max(SLOW_FLOOR),
            Sample::Ok { latency_secs } => {
                let factor = (1.0 - latency_secs / REQUEST_TIMEOUT_SECS).clamp(0.0, 1.0);
                inner.health += HEALTH_W_OK * factor;
            }
        }
        inner.health = inner.health.clamp(0.0, 1.0);
        inner.quality = classify(before, inner.health);
        let quality = inner.quality;

        let restored = (quality == Quality::Good && before != Quality::Good)
            || (before == Quality::Lost && quality != Quality::Lost);
        if restored {
            // A later, unrelated problem starts fresh.
            inner.snooze_next = SNOOZE_BASE;
            inner.snooze_updated = now;
        }
        let toast = quality == Quality::Poor && before == Quality::Good;
        let alarm = quality == Quality::Lost && now >= inner.snooze_until;
        let investigating = matches!(sample, Sample::Failed | Sample::TimedOut | Sample::Slow)
            || inner.health < BAND_POOR_EXIT;
        Report {
            quality,
            toast,
            alarm,
            restored,
            next_poll_ms: ((if investigating {
                FAST_POLL_SECS
            } else {
                SLOW_POLL_SECS
            }) * 1000.0) as u64,
        }
    }

    /// The player pressed retry: quiet for a window that grows with each retry and relaxes in calm.
    pub fn retry(&self, now: f64) {
        let mut inner = self.inner();
        let dt = now - inner.snooze_updated;
        inner.snooze_updated = now;
        let excess = inner.snooze_next - SNOOZE_BASE;
        if dt > 0.0 && excess > 0.0 {
            inner.snooze_next = SNOOZE_BASE + excess * 0.5f64.powf(dt / SNOOZE_DECAY_HALFLIFE);
        }
        inner.snooze_until = now + inner.snooze_next;
        inner.snooze_next = (inner.snooze_next * SNOOZE_GROWTH).min(SNOOZE_MAX);
    }
}

pub fn global() -> &'static Monitor {
    static MONITOR: std::sync::OnceLock<Monitor> = std::sync::OnceLock::new();
    MONITOR.get_or_init(Monitor::default)
}

#[cfg(test)]
mod tests {
    use super::*;

    const OK: Sample = Sample::Ok { latency_secs: 0.1 };

    fn fail(monitor: &Monitor, times: usize) -> Report {
        let mut last = None;
        for i in 0..times {
            last = Some(monitor.observe(Sample::Failed, i as f64));
        }
        last.unwrap()
    }

    #[test]
    fn two_failures_make_it_poor_and_four_make_it_lost() {
        let monitor = Monitor::default();
        assert_eq!(fail(&monitor, 1).quality, Quality::Good);
        let poor = monitor.observe(Sample::Failed, 1.0);
        assert_eq!(poor.quality, Quality::Poor);
        assert!(poor.toast, "the first step down warns");
        assert!(!poor.alarm);
        monitor.observe(Sample::Failed, 2.0);
        let lost = monitor.observe(Sample::Failed, 3.0);
        assert_eq!(lost.quality, Quality::Lost);
        assert!(lost.alarm && !lost.toast);
    }

    #[test]
    fn a_slow_link_is_poor_and_never_lost() {
        let monitor = Monitor::default();
        let reports: Vec<Report> = (0..20)
            .map(|t| monitor.observe(Sample::Slow, t as f64))
            .collect();
        assert!(reports.iter().any(|r| r.toast));
        assert!(reports.iter().all(|r| !r.alarm));
        assert_eq!(reports.last().unwrap().quality, Quality::Poor);
    }

    #[test]
    fn bytes_arriving_take_a_lost_connection_out_of_lost_and_the_dialog_away() {
        let monitor = Monitor::default();
        assert!(fail(&monitor, 5).alarm);
        let slow = monitor.observe(Sample::Slow, 10.0);
        assert_eq!(slow.quality, Quality::Poor);
        assert!(slow.restored && !slow.alarm && !slow.toast);
    }

    #[test]
    fn a_link_alternating_slow_and_timed_out_does_not_flap_the_dialog() {
        let monitor = Monitor::default();
        assert!(fail(&monitor, 5).alarm);
        let reports: Vec<Report> = (0..20)
            .map(|t| {
                let sample = if t % 2 == 0 {
                    Sample::Slow
                } else {
                    Sample::TimedOut
                };
                monitor.observe(sample, 10.0 + t as f64)
            })
            .collect();
        assert!(reports
            .iter()
            .all(|r| r.quality == Quality::Poor && !r.alarm));
        assert_eq!(reports.iter().filter(|r| r.restored).count(), 1);
    }

    #[test]
    fn traffic_counts_from_the_moment_asked_about() {
        let before = monotonic_ms();
        note_traffic();
        assert!(traffic_since(before));
        assert!(!traffic_since(u64::MAX - 1));
    }

    #[test]
    fn a_lucky_ping_does_not_leave_lost_and_two_clean_ones_do() {
        let monitor = Monitor::default();
        fail(&monitor, 5);
        let one = monitor.observe(OK, 10.0);
        assert_eq!(one.quality, Quality::Lost, "hysteresis");
        let two = monitor.observe(OK, 11.0);
        assert_eq!(two.quality, Quality::Good);
        assert!(two.restored && !two.alarm);
        assert!(monitor.is_good());
    }

    #[test]
    fn a_slow_success_heals_less_than_a_fast_one() {
        let slow = Monitor::default();
        let fast = Monitor::default();
        for monitor in [&slow, &fast] {
            fail(monitor, 4);
        }
        slow.observe(Sample::Ok { latency_secs: 2.9 }, 10.0);
        fast.observe(Sample::Ok { latency_secs: 0.05 }, 10.0);
        assert!(slow.inner().health < fast.inner().health);
    }

    #[test]
    fn it_polls_fast_while_degraded_and_slowly_when_solidly_good() {
        let monitor = Monitor::default();
        assert_eq!(monitor.observe(OK, 0.0).next_poll_ms, 10_000);
        assert_eq!(monitor.observe(Sample::Failed, 1.0).next_poll_ms, 500);
        for t in 2..5 {
            monitor.observe(OK, t as f64);
        }
        assert_eq!(monitor.observe(OK, 6.0).next_poll_ms, 10_000);
    }

    #[test]
    fn retry_snoozes_the_dialog_with_a_growing_window() {
        let monitor = Monitor::default();
        fail(&monitor, 4);
        assert!(monitor.observe(Sample::Failed, 10.0).alarm);
        monitor.retry(10.0);
        assert!(
            !monitor.observe(Sample::Failed, 19.0).alarm,
            "quiet for 10 s"
        );
        assert!(monitor.observe(Sample::Failed, 20.0).alarm);
        monitor.retry(20.0);
        // the window doubled to 20 s, less what relaxed during the 10 s of calm in between
        assert!(
            !monitor.observe(Sample::Failed, 35.0).alarm,
            "longer the second time"
        );
        assert!(monitor.observe(Sample::Failed, 40.0).alarm);
    }

    #[test]
    fn the_snooze_window_is_capped_and_relaxes_during_calm() {
        let monitor = Monitor::default();
        let mut now = 0.0;
        for _ in 0..10 {
            monitor.retry(now);
            now += 1.0;
        }
        assert_eq!(monitor.inner().snooze_next, SNOOZE_MAX);
        // a long calm brings the next window back toward the base
        monitor.retry(now + 10.0 * SNOOZE_DECAY_HALFLIFE);
        assert!(monitor.inner().snooze_until - (now + 10.0 * SNOOZE_DECAY_HALFLIFE) < 11.0);
    }
}
