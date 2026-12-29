//! The 7-day login streak (1.x `StreakManager`, #3018): a day counts when the player enters a world,
//! never for opening the app. Day 3 is a checkpoint: missing a day after reaching it restarts the
//! run at day 4, and its reward stays claimable. Claiming day 7 ends the streak for the account.
//! State is local to the install, one entry per wallet; Discover is the only place that shows it.

use std::{collections::HashMap, fs, io, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::{
    analytics::{
        data_definition::{SegmentEvent, SegmentEventCustom},
        global::analytics,
    },
    places::ClaimFailure,
};

mod rewards;
#[cfg(test)]
mod tests;

pub use rewards::{campaign_for, reward_urn};

pub const CHECKPOINT_DAY: u32 = 3;
pub const FINAL_DAY: u32 = 7;
pub const REWARD_DAYS: [u32; 2] = [CHECKPOINT_DAY, FINAL_DAY];

/// One slot of the 7-day row, as `Streak/Day` draws it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum DayState {
    Empty,
    /// The day a jump-in today would count.
    Current,
    Completed,
    /// A reward day that counted and is waiting to be claimed.
    CurrentCompleted,
    Claimed,
    /// A claimed reward day once both rewards are claimed.
    CompletedClaimed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct StreakDay {
    pub reward: bool,
    pub state: DayState,
}

/// What a streak modal says; each one is one title and subtitle in the shell's catalogue.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum StreakModalKind {
    Welcome,
    /// Working towards the day 3 reward.
    Progress,
    /// Day 3 claimed, working towards day 7.
    ProgressFinal,
    /// Day 7 is the one a jump-in today counts.
    LastDay,
    /// Missed a day before reaching day 3: back to day 1.
    Lost,
    /// Missed a day after day 3: back to day 4.
    LostAfterCheckpoint,
    ClaimCheckpoint,
    ClaimFinal,
    /// Both rewards are waiting.
    ClaimBoth,
    /// Both rewards claimed.
    Complete,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct StreakReward {
    pub day: u32,
    pub urn: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct StreakModal {
    pub kind: StreakModalKind,
    /// The day the title counts (`{day} days streak!`).
    pub day: u32,
    pub days: Vec<StreakDay>,
    /// Both rewards claimed: the row draws its completed panel.
    pub completed: bool,
    /// The rewards on the pedestal, the next one or both.
    pub rewards: Vec<StreakReward>,
    /// Every reward on the pedestal is claimed already.
    pub rewards_claimed: bool,
    pub claimable: Vec<u32>,
}

/// The Discover widget.
#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct StreakView {
    pub visible: bool,
    pub days: Vec<StreakDay>,
    pub completed: bool,
    pub claimable: Vec<u32>,
}

/// Developer actions from Settings › Dev Tools, to walk through the days without waiting them out.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum StreakDebugAction {
    /// The calendar moves a day on: twice without a jump-in misses one.
    AdvanceDay,
    RewindDay,
    Reset,
    SimulateJumpIn,
}

/// The modal a credit queues for the next Discover landing.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Celebration {
    Welcome,
    Progress,
    Lost,
    D3,
    D7,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct WalletStreak {
    /// Furthest day counted in the current run, 0..=7.
    pub progress_day: u32,
    /// Local calendar day (days since 1 CE) of the last counted jump-in.
    pub last_credit_day: Option<i64>,
    pub d3_claimed: bool,
    pub d7_claimed: bool,
    pub pending: Option<Celebration>,
    /// The local day whose reminder Discover already showed.
    pub reminded_on: Option<i64>,
    /// What the last landing modal took, to give back if it never reached the screen. The take is
    /// saved at once but this is not, so it only covers the process that took it.
    #[serde(skip)]
    taken: Option<(Option<Celebration>, Option<i64>)>,
}

impl WalletStreak {
    fn gap(&self, today: i64) -> Option<i64> {
        self.last_credit_day.map(|last| today - last)
    }

    /// Where a missed day sends the run: day 3 once reached, else the start.
    fn floor(&self) -> u32 {
        if self.progress_day >= CHECKPOINT_DAY {
            CHECKPOINT_DAY
        } else {
            0
        }
    }

    /// Counts today's jump-in once per local day and queues its modal. Returns the day counted.
    pub fn credit(&mut self, today: i64) -> Option<u32> {
        if self.d7_claimed {
            return None;
        }
        match self.gap(today) {
            None => {
                self.progress_day = 1;
                self.pending = Some(Celebration::Welcome);
            }
            Some(gap) if gap <= 0 => return None,
            Some(1) => {
                self.progress_day = (self.progress_day + 1).min(FINAL_DAY);
                self.pending = Some(match self.claimable().last() {
                    Some(&FINAL_DAY) => Celebration::D7,
                    Some(_) => Celebration::D3,
                    None => Celebration::Progress,
                });
            }
            Some(_) => {
                self.progress_day = self.floor() + 1;
                // The reminder already said it today: the player does not hear it twice.
                self.pending = (self.reminded_on != Some(today)).then_some(Celebration::Lost);
            }
        }
        self.last_credit_day = Some(today);
        self.taken = None;
        Some(self.progress_day)
    }

    /// The progress to show: a run that missed a day reads as reset before the next jump-in
    /// commits it.
    pub fn effective_progress(&self, today: i64) -> u32 {
        match self.gap(today) {
            Some(gap) if gap > 1 && self.progress_day > 0 => self.floor(),
            _ => self.progress_day,
        }
    }

    /// The day a jump-in today would count, or 0 when today already counted or the streak ended.
    pub fn pending_day(&self, today: i64) -> u32 {
        if self.d7_claimed {
            return 0;
        }
        match self.gap(today) {
            None => 1,
            Some(gap) if gap <= 0 => 0,
            Some(1) => (self.progress_day + 1).min(FINAL_DAY),
            Some(_) => self.floor() + 1,
        }
    }

    /// A day was missed and the next jump-in restarts the run.
    pub fn reset_pending(&self, today: i64) -> bool {
        self.gap(today).is_some_and(|gap| gap > 1)
    }

    /// Reward days reached and not claimed; day 3 never expires.
    pub fn claimable(&self) -> Vec<u32> {
        let mut days = Vec::new();
        if self.progress_day >= CHECKPOINT_DAY && !self.d3_claimed {
            days.push(CHECKPOINT_DAY);
        }
        if self.progress_day >= FINAL_DAY && !self.d7_claimed {
            days.push(FINAL_DAY);
        }
        days
    }

    /// Hidden once day 7 is claimed, from the next local day on.
    pub fn widget_visible(&self, today: i64) -> bool {
        !self.d7_claimed || self.last_credit_day == Some(today)
    }

    fn claimed(&self, day: u32) -> bool {
        match day {
            CHECKPOINT_DAY => self.d3_claimed,
            FINAL_DAY => self.d7_claimed,
            _ => false,
        }
    }

    fn all_claimed(&self) -> bool {
        self.d3_claimed && self.d7_claimed
    }

    /// The row with `progress` days counted and `today_day` (0: none) waiting for today's jump-in.
    pub fn row(&self, progress: u32, today_day: u32) -> Vec<StreakDay> {
        let all_claimed = self.all_claimed();
        (1..=FINAL_DAY)
            .map(|day| {
                let reward = REWARD_DAYS.contains(&day);
                let state = if reward && self.claimed(day) {
                    if all_claimed {
                        DayState::CompletedClaimed
                    } else {
                        DayState::Claimed
                    }
                } else if day <= progress || all_claimed {
                    if reward {
                        DayState::CurrentCompleted
                    } else {
                        DayState::Completed
                    }
                } else if day == today_day {
                    DayState::Current
                } else {
                    DayState::Empty
                };
                StreakDay { reward, state }
            })
            .collect()
    }

    pub fn view(&self, today: i64) -> StreakView {
        StreakView {
            visible: self.widget_visible(today),
            days: self.row(self.effective_progress(today), self.pending_day(today)),
            completed: self.all_claimed(),
            claimable: self.claimable_now(today),
        }
    }

    /// What the widget offers to claim: nothing while a missed day has the streak ended, as the
    /// modal it opens says.
    fn claimable_now(&self, today: i64) -> Vec<u32> {
        if self.reset_pending(today) {
            Vec::new()
        } else {
            self.claimable()
        }
    }

    fn kind_for_claim(&self) -> StreakModalKind {
        let claimable = self.claimable();
        match claimable.as_slice() {
            [] => StreakModalKind::Complete,
            [_, _] => StreakModalKind::ClaimBoth,
            [FINAL_DAY] => StreakModalKind::ClaimFinal,
            _ => StreakModalKind::ClaimCheckpoint,
        }
    }

    fn progress_kind(&self, day: u32) -> StreakModalKind {
        if day >= FINAL_DAY {
            StreakModalKind::LastDay
        } else if self.d3_claimed {
            StreakModalKind::ProgressFinal
        } else {
            StreakModalKind::Progress
        }
    }

    fn lost_kind(progress: u32) -> StreakModalKind {
        if progress >= CHECKPOINT_DAY {
            StreakModalKind::LostAfterCheckpoint
        } else {
            StreakModalKind::Lost
        }
    }

    fn modal(&self, kind: StreakModalKind, day: u32, progress: u32, today_day: u32) -> StreakModal {
        let shown: Vec<u32> = if self.claimable().len() > 1 || self.all_claimed() {
            REWARD_DAYS.to_vec()
        } else if self.d3_claimed {
            vec![FINAL_DAY]
        } else {
            vec![CHECKPOINT_DAY]
        };
        StreakModal {
            kind,
            day,
            days: self.row(progress, today_day),
            completed: self.all_claimed(),
            rewards_claimed: shown.iter().all(|&day| self.claimed(day)),
            rewards: shown
                .into_iter()
                .map(|day| StreakReward {
                    day,
                    urn: reward_urn(day).to_string(),
                })
                .collect(),
            claimable: self.claimable(),
        }
    }

    /// The modal for a credit that was just counted: its day reads as done.
    fn celebration_modal(&self, celebration: Celebration) -> StreakModal {
        let progress = self.progress_day;
        let kind = match celebration {
            Celebration::Welcome => StreakModalKind::Welcome,
            Celebration::Progress => self.progress_kind(progress),
            Celebration::Lost => Self::lost_kind(progress),
            Celebration::D3 | Celebration::D7 => self.kind_for_claim(),
        };
        self.modal(kind, progress, progress, progress)
    }

    /// What the modal shows right now, from the widget or as today's reminder.
    pub fn current_modal(&self, today: i64) -> StreakModal {
        let pending = self.pending_day(today);
        let progress = self.effective_progress(today);
        let day = if pending > 0 { pending } else { progress };
        let kind = if self.all_claimed() {
            StreakModalKind::Complete
        } else if self.reset_pending(today) {
            Self::lost_kind(progress)
        } else if !self.claimable().is_empty() {
            self.kind_for_claim()
        } else if pending == 1 {
            StreakModalKind::Welcome
        } else {
            self.progress_kind(day)
        };
        self.modal(kind, day, progress, pending)
    }

    /// The modal for a Discover landing, shown once: a fresh credit's celebration, else a
    /// reminder for a day not counted yet.
    pub fn take_landing_modal(&mut self, today: i64) -> Option<StreakModal> {
        let before = (self.pending, self.reminded_on);
        let modal = self.take_landing(today);
        if modal.is_some() {
            // A moved reminder means the reminder was returned: any celebration was dropped.
            let pending = if self.reminded_on == before.1 {
                before.0
            } else {
                None
            };
            self.taken = Some((pending, before.1));
        }
        modal
    }

    /// Gives back what the last landing modal took when it never reached the screen.
    pub fn requeue_landing(&mut self) {
        if let Some((pending, reminded_on)) = self.taken.take() {
            self.pending = pending;
            self.reminded_on = reminded_on;
        }
    }

    fn take_landing(&mut self, today: i64) -> Option<StreakModal> {
        if let Some(celebration) = self.pending.take() {
            let claimed_since = matches!(celebration, Celebration::D3 | Celebration::D7)
                && self.claimable().is_empty();
            if !claimed_since {
                return Some(self.celebration_modal(celebration));
            }
        }
        let pending = self.pending_day(today);
        if pending == 0 || self.reminded_on == Some(today) {
            return None;
        }
        self.reminded_on = Some(today);
        Some(self.current_modal(today))
    }

    pub fn mark_claimed(&mut self, day: u32) {
        match day {
            CHECKPOINT_DAY => self.d3_claimed = true,
            FINAL_DAY => self.d7_claimed = true,
            _ => {}
        }
    }

    fn debug(&mut self, action: StreakDebugAction, today: i64) {
        match action {
            StreakDebugAction::AdvanceDay => {
                if let Some(last) = self.last_credit_day.as_mut() {
                    *last -= 1;
                    // The reminder moves with the calendar so the new day can show its own.
                    self.reminded_on = self.reminded_on.map(|day| day - 1);
                }
            }
            StreakDebugAction::RewindDay => {
                if self.progress_day == 0 {
                    return;
                }
                self.progress_day -= 1;
                if self.progress_day == 0 {
                    self.last_credit_day = None;
                    self.reminded_on = None;
                } else if let Some(last) = self.last_credit_day.as_mut() {
                    *last -= 1;
                    self.reminded_on = self.reminded_on.map(|day| day - 1);
                }
                self.d3_claimed &= self.progress_day >= CHECKPOINT_DAY;
                self.d7_claimed &= self.progress_day >= FINAL_DAY;
            }
            StreakDebugAction::Reset => *self = Self::default(),
            StreakDebugAction::SimulateJumpIn => {
                self.credit(today);
            }
        }
    }
}

pub type Wallets = HashMap<String, WalletStreak>;

pub trait StreakStore: Send + Sync {
    fn load(&self) -> Wallets;
    fn save(&self, wallets: &Wallets) -> io::Result<()>;
}

pub struct FileStreakStore(pub PathBuf);

impl StreakStore for FileStreakStore {
    fn load(&self) -> Wallets {
        fs::read_to_string(&self.0)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    fn save(&self, wallets: &Wallets) -> io::Result<()> {
        let tmp = self.0.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_string(wallets)?)?;
        fs::rename(tmp, &self.0)
    }
}

/// Every wallet's streak on this install, saved after each change.
pub struct LoginStreak {
    store: Box<dyn StreakStore>,
    wallets: Mutex<Wallets>,
}

impl LoginStreak {
    pub fn new(store: Box<dyn StreakStore>) -> Self {
        let wallets = Mutex::new(store.load());
        Self { store, wallets }
    }

    /// Runs `f` on `wallet`'s streak and saves it when `f` changed it.
    fn with<R>(&self, wallet: &str, f: impl FnOnce(&mut WalletStreak) -> R) -> R {
        let mut wallets = self.wallets.lock().unwrap_or_else(|e| e.into_inner());
        let entry = wallets.entry(wallet.to_lowercase()).or_default();
        let before = entry.clone();
        let result = f(entry);
        if *entry != before {
            if let Err(error) = self.store.save(&wallets) {
                tracing::warn!("login streak not saved: {error}");
            }
        }
        result
    }

    /// A jump-in: counts the day and reports it as 1.x does.
    pub fn credit(&self, wallet: &str, today: i64, is_guest: bool) -> Option<u32> {
        let day = self.with(wallet, |s| s.credit(today))?;
        track(
            "LOGIN_STREAK_DAY_COUNTED",
            json!({ "day": day, "is_guest": is_guest }),
        );
        Some(day)
    }

    pub fn view(&self, wallet: &str, today: i64) -> StreakView {
        self.with(wallet, |s| s.view(today))
    }

    pub fn current_modal(&self, wallet: &str, today: i64) -> StreakModal {
        self.with(wallet, |s| s.current_modal(today))
    }

    pub fn take_landing_modal(&self, wallet: &str, today: i64) -> Option<StreakModal> {
        self.with(wallet, |s| s.take_landing_modal(today))
    }

    pub fn requeue_landing(&self, wallet: &str) {
        self.with(wallet, |s| s.requeue_landing());
    }

    pub fn claimable(&self, wallet: &str) -> Vec<u32> {
        self.with(wallet, |s| s.claimable())
    }

    pub fn debug(&self, wallet: &str, action: StreakDebugAction, today: i64) {
        self.with(wallet, |s| s.debug(action, today));
    }

    /// Claims every reward in `days` with `claim_one`, marking each one granted (or owned already)
    /// as claimed. Returns why the last failed one failed, if any did.
    pub async fn claim<F, Fut>(
        &self,
        wallet: &str,
        days: &[u32],
        mut claim_one: F,
    ) -> Option<ClaimFailure>
    where
        F: FnMut(u32) -> Fut,
        Fut: std::future::Future<Output = Result<(), (ClaimFailure, String)>>,
    {
        let mut failure = None;
        for &day in days {
            let reward = format!("d{day}");
            match claim_one(day).await {
                Ok(()) => {
                    self.with(wallet, |s| s.mark_claimed(day));
                    track(
                        "LOGIN_STREAK_CLAIM",
                        json!({ "reward": reward, "result": "success" }),
                    );
                }
                Err((reason, detail)) => {
                    let code = detail.split(':').next().unwrap_or_default();
                    track(
                        "LOGIN_STREAK_CLAIM",
                        json!({ "reward": reward, "result": "error", "error_code": code }),
                    );
                    failure = Some(reason);
                }
            }
        }
        failure
    }
}

fn track(name: &str, properties: serde_json::Value) {
    if let Some(analytics) = analytics() {
        analytics.queue_event(SegmentEvent::Custom(SegmentEventCustom {
            name: name.to_string(),
            properties,
        }));
    }
}

/// The local calendar day of `unix_seconds`, the unit the streak counts in.
pub fn local_day(unix_seconds: i64) -> i64 {
    use chrono::{Datelike, Local, TimeZone};
    Local
        .timestamp_opt(unix_seconds, 0)
        .earliest()
        .map_or(unix_seconds.div_euclid(86_400), |time| {
            i64::from(time.date_naive().num_days_from_ce())
        })
}

/// Counts a day each time the player lands in a world.
struct JumpIns(&'static crate::Core);

impl crate::app::AppEvents for JumpIns {
    fn state_changed(&self, state: &crate::app::State) {
        if !matches!(state, crate::app::State::InWorld { .. }) {
            return;
        }
        let core = self.0;
        // Listeners run under the app lock: the session is read off it.
        core.handle().spawn(async move {
            let account = core.with_session(|s| {
                let wallet = s.try_address()?;
                Some((
                    format!("{wallet:#x}"),
                    s.is_thirdweb_guest && !s.is_thirdweb_guest_upgraded,
                ))
            });
            if let Some((wallet, is_guest)) = account {
                let today = local_day(crate::analytics::session::unix_now());
                global(core).credit(&wallet, today, is_guest);
            }
        });
    }
    fn engine_required(&self) {}
    fn avatar_preview_mode(&self, _on: bool) {}
    fn scene_crashed(&self) {}
}

pub(crate) fn wire(core: &'static crate::Core) {
    core.add_app_listener(std::sync::Arc::new(JumpIns(core)));
}

/// The process-wide streak, made on first use from the core's data dir.
pub fn global(core: &crate::Core) -> &'static LoginStreak {
    static STREAK: std::sync::OnceLock<LoginStreak> = std::sync::OnceLock::new();
    STREAK.get_or_init(|| {
        LoginStreak::new(Box::new(FileStreakStore(
            core.data_dir().join("login_streak.json"),
        )))
    })
}
