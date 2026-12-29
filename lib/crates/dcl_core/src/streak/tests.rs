use std::sync::Arc;

use super::*;

const MONDAY: i64 = 739_000;
const WALLET: &str = "0xABC0000000000000000000000000000000000001";

use DayState::{Claimed, Completed, CompletedClaimed, Current, CurrentCompleted, Empty};
use StreakModalKind as Kind;

fn days(streak: &mut WalletStreak, from: i64, count: i64) {
    for day in from..from + count {
        streak.credit(day);
    }
}

fn states(row: &[StreakDay]) -> Vec<DayState> {
    row.iter().map(|day| day.state).collect()
}

#[test]
fn the_first_jump_in_counts_day_one_once_a_day() {
    let mut streak = WalletStreak::default();
    assert_eq!(streak.credit(MONDAY), Some(1));
    assert_eq!(streak.pending, Some(Celebration::Welcome));
    assert_eq!(streak.credit(MONDAY), None);
    assert_eq!(streak.progress_day, 1);
    assert_eq!(streak.pending_day(MONDAY), 0);
    assert_eq!(streak.pending_day(MONDAY + 1), 2);
}

#[test]
fn consecutive_days_reach_the_rewards() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 2);
    assert_eq!(streak.pending, Some(Celebration::Progress));
    streak.credit(MONDAY + 2);
    assert_eq!(streak.progress_day, 3);
    assert_eq!(streak.pending, Some(Celebration::D3));
    assert_eq!(streak.claimable(), vec![3]);

    streak.mark_claimed(3);
    days(&mut streak, MONDAY + 3, 4);
    assert_eq!(streak.progress_day, 7);
    assert_eq!(streak.pending, Some(Celebration::D7));
    assert_eq!(streak.claimable(), vec![7]);
}

#[test]
fn a_missed_day_restarts_from_the_start_or_from_day_four() {
    let mut early = WalletStreak::default();
    days(&mut early, MONDAY, 2);
    assert_eq!(early.effective_progress(MONDAY + 3), 0);
    assert_eq!(early.pending_day(MONDAY + 3), 1);
    assert!(early.reset_pending(MONDAY + 3));
    assert_eq!(early.current_modal(MONDAY + 3).kind, Kind::Lost);
    assert_eq!(early.credit(MONDAY + 3), Some(1));
    assert_eq!(early.pending, Some(Celebration::Lost));

    let mut late = WalletStreak::default();
    days(&mut late, MONDAY, 5);
    late.mark_claimed(3);
    assert_eq!(late.effective_progress(MONDAY + 7), 3);
    let modal = late.current_modal(MONDAY + 7);
    assert_eq!(modal.kind, Kind::LostAfterCheckpoint);
    assert_eq!(
        states(&modal.days),
        [Completed, Completed, Claimed, Current, Empty, Empty, Empty]
    );
    assert_eq!(late.credit(MONDAY + 7), Some(4));
    assert_eq!(
        late.take_landing_modal(MONDAY + 7).unwrap().kind,
        Kind::LostAfterCheckpoint
    );
}

#[test]
fn an_unclaimed_day_three_stays_claimable_after_a_missed_day() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 3);
    days(&mut streak, MONDAY + 5, 1);
    assert_eq!(streak.progress_day, 4);
    assert_eq!(streak.claimable(), vec![3]);
    let modal = streak.current_modal(MONDAY + 5);
    assert_eq!(modal.kind, Kind::ClaimCheckpoint);
    assert_eq!(
        states(&modal.days),
        [
            Completed,
            Completed,
            CurrentCompleted,
            Completed,
            Empty,
            Empty,
            Empty
        ]
    );
}

#[test]
fn the_widget_offers_no_claim_while_the_streak_has_ended() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 3);
    assert_eq!(streak.view(MONDAY + 3).claimable, vec![3]);
    assert!(streak.view(MONDAY + 5).claimable.is_empty());
    assert_eq!(
        streak.current_modal(MONDAY + 5).kind,
        Kind::LostAfterCheckpoint
    );
    streak.credit(MONDAY + 5);
    assert_eq!(streak.view(MONDAY + 5).claimable, vec![3]);
}

#[test]
fn a_queued_celebration_is_dropped_once_its_reward_is_claimed() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 3);
    assert_eq!(streak.pending, Some(Celebration::D3));
    streak.mark_claimed(3);
    assert_eq!(streak.take_landing_modal(MONDAY + 2), None);
    assert_eq!(streak.pending, None);
}

#[test]
fn a_landing_modal_that_never_showed_comes_back() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 1);
    assert!(streak.take_landing_modal(MONDAY).is_some());
    assert_eq!(streak.take_landing_modal(MONDAY), None);
    streak.requeue_landing();
    assert_eq!(streak.pending, Some(Celebration::Welcome));
    assert!(streak.take_landing_modal(MONDAY).is_some());

    assert!(streak.take_landing_modal(MONDAY + 1).is_some());
    streak.requeue_landing();
    assert_eq!(streak.reminded_on, None);
    assert!(streak.take_landing_modal(MONDAY + 1).is_some());
}

#[test]
fn a_dropped_celebration_is_not_given_back_with_the_reminder() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 3);
    streak.mark_claimed(3);
    assert!(streak.take_landing_modal(MONDAY + 3).is_some());
    streak.requeue_landing();
    assert_eq!(streak.pending, None);
    assert_eq!(streak.reminded_on, None);
}

#[test]
fn skipping_the_day_three_claim_until_day_seven_claims_both() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 7);
    assert_eq!(streak.claimable(), vec![3, 7]);
    let modal = streak.take_landing_modal(MONDAY + 6).unwrap();
    assert_eq!(modal.kind, Kind::ClaimBoth);
    assert_eq!(
        modal.rewards.iter().map(|r| r.day).collect::<Vec<_>>(),
        vec![3, 7]
    );
    assert!(!modal.rewards_claimed);
}

#[test]
fn claiming_day_seven_ends_the_streak_and_hides_the_widget_the_next_day() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 7);
    streak.mark_claimed(3);
    streak.mark_claimed(7);
    assert_eq!(streak.credit(MONDAY + 7), None);
    assert!(streak.view(MONDAY + 6).visible);
    assert!(!streak.view(MONDAY + 7).visible);

    let view = streak.view(MONDAY + 6);
    assert!(view.completed);
    assert_eq!(
        states(&view.days),
        [
            Completed,
            Completed,
            CompletedClaimed,
            Completed,
            Completed,
            Completed,
            CompletedClaimed
        ]
    );
    let modal = streak.current_modal(MONDAY + 6);
    assert_eq!(modal.kind, Kind::Complete);
    assert!(modal.rewards_claimed);
    assert_eq!(modal.rewards.len(), 2);
}

#[test]
fn the_widget_marks_today_until_the_jump_in_counts_it() {
    let mut streak = WalletStreak::default();
    assert_eq!(
        states(&streak.view(MONDAY).days),
        [Current, Empty, Empty, Empty, Empty, Empty, Empty]
    );
    days(&mut streak, MONDAY, 4);
    streak.mark_claimed(3);
    assert_eq!(
        states(&streak.view(MONDAY + 4).days),
        [Completed, Completed, Claimed, Completed, Current, Empty, Empty]
    );
    streak.credit(MONDAY + 4);
    assert_eq!(
        states(&streak.view(MONDAY + 4).days),
        [Completed, Completed, Claimed, Completed, Completed, Empty, Empty]
    );
}

#[test]
fn a_landing_shows_the_celebration_then_one_reminder_per_day() {
    let mut streak = WalletStreak::default();
    let welcome = streak.take_landing_modal(MONDAY).unwrap();
    assert_eq!(welcome.kind, Kind::Welcome);
    assert_eq!(states(&welcome.days)[0], Current);
    assert_eq!(streak.take_landing_modal(MONDAY), None);

    streak.credit(MONDAY);
    let celebration = streak.take_landing_modal(MONDAY).unwrap();
    assert_eq!(celebration.kind, Kind::Welcome);
    assert_eq!(states(&celebration.days)[0], Completed);
    assert_eq!(streak.take_landing_modal(MONDAY), None);

    let reminder = streak.take_landing_modal(MONDAY + 1).unwrap();
    assert_eq!((reminder.kind, reminder.day), (Kind::Progress, 2));
    assert_eq!(states(&reminder.days)[..2], [Completed, Current]);
    assert_eq!(streak.take_landing_modal(MONDAY + 1), None);
}

#[test]
fn the_progress_copy_follows_the_next_reward() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 2);
    assert_eq!(streak.current_modal(MONDAY + 1).kind, Kind::Progress);
    assert_eq!(streak.current_modal(MONDAY + 1).day, 2);
    streak.credit(MONDAY + 2);
    streak.mark_claimed(3);
    days(&mut streak, MONDAY + 3, 2);
    let day_five = streak.current_modal(MONDAY + 5);
    assert_eq!((day_five.kind, day_five.day), (Kind::ProgressFinal, 6));
    assert_eq!(
        day_five
            .rewards
            .iter()
            .map(|r| r.urn.as_str())
            .collect::<Vec<_>>(),
        vec![reward_urn(7)]
    );
    streak.credit(MONDAY + 5);
    assert_eq!(streak.current_modal(MONDAY + 6).kind, Kind::LastDay);
}

#[test]
fn dev_tools_walk_the_calendar() {
    let mut streak = WalletStreak::default();
    streak.debug(StreakDebugAction::SimulateJumpIn, MONDAY);
    streak.debug(StreakDebugAction::AdvanceDay, MONDAY);
    assert_eq!(streak.pending_day(MONDAY), 2);
    streak.debug(StreakDebugAction::AdvanceDay, MONDAY);
    assert!(streak.reset_pending(MONDAY));

    days(&mut streak, MONDAY + 1, 3);
    streak.mark_claimed(3);
    streak.debug(StreakDebugAction::RewindDay, MONDAY + 3);
    assert_eq!(streak.progress_day, 2);
    assert!(!streak.d3_claimed);
    streak.debug(StreakDebugAction::Reset, MONDAY + 3);
    assert_eq!(streak, WalletStreak::default());
}

fn dev(streak: &mut WalletStreak, action: StreakDebugAction) {
    streak.debug(action, MONDAY);
}

#[test]
fn dev_tools_advance_shows_the_reset_after_a_closed_day_four_reminder() {
    use StreakDebugAction::{AdvanceDay, SimulateJumpIn};
    let mut streak = WalletStreak::default();
    for _ in 0..2 {
        dev(&mut streak, SimulateJumpIn);
        dev(&mut streak, AdvanceDay);
    }
    dev(&mut streak, SimulateJumpIn);
    dev(&mut streak, AdvanceDay);
    assert_eq!(
        streak.take_landing_modal(MONDAY).unwrap().kind,
        Kind::ClaimCheckpoint
    );
    assert_eq!(streak.take_landing_modal(MONDAY).unwrap().day, 4);
    dev(&mut streak, AdvanceDay);
    dev(&mut streak, AdvanceDay);
    assert_eq!(
        streak.take_landing_modal(MONDAY).unwrap().kind,
        Kind::LostAfterCheckpoint
    );
    assert_eq!(streak.take_landing_modal(MONDAY), None);
}

#[test]
fn dev_tools_advance_repeats_the_days_reminder() {
    use StreakDebugAction::{AdvanceDay, SimulateJumpIn};
    let mut streak = WalletStreak::default();
    dev(&mut streak, SimulateJumpIn);
    streak.take_landing_modal(MONDAY);
    dev(&mut streak, AdvanceDay);
    assert_eq!(streak.take_landing_modal(MONDAY).unwrap().day, 2);
    assert_eq!(streak.take_landing_modal(MONDAY), None);
    dev(&mut streak, AdvanceDay);
    assert!(streak.take_landing_modal(MONDAY).is_some());
}

#[test]
fn dev_tools_rewind_repeats_the_days_reminder() {
    use StreakDebugAction::{AdvanceDay, RewindDay, SimulateJumpIn};
    let mut streak = WalletStreak::default();
    dev(&mut streak, SimulateJumpIn);
    dev(&mut streak, AdvanceDay);
    dev(&mut streak, SimulateJumpIn);
    streak.take_landing_modal(MONDAY);
    streak.take_landing_modal(MONDAY);
    dev(&mut streak, RewindDay);
    assert_eq!(streak.take_landing_modal(MONDAY).unwrap().day, 2);
    assert!(streak.reminded_on <= Some(MONDAY));
    dev(&mut streak, RewindDay);
    assert_eq!(streak.reminded_on, None);
    assert_eq!(
        streak.take_landing_modal(MONDAY).unwrap().kind,
        Kind::Welcome
    );
}

#[derive(Default)]
struct Memory(Mutex<Wallets>, Mutex<u32>);

impl StreakStore for Arc<Memory> {
    fn load(&self) -> Wallets {
        self.0.lock().unwrap().clone()
    }
    fn save(&self, wallets: &Wallets) -> io::Result<()> {
        *self.0.lock().unwrap() = wallets.clone();
        *self.1.lock().unwrap() += 1;
        Ok(())
    }
}

#[test]
fn each_wallet_keeps_its_own_streak_and_only_changes_are_saved() {
    let memory = Arc::new(Memory::default());
    let streak = LoginStreak::new(Box::new(memory.clone()));
    assert_eq!(streak.credit(WALLET, MONDAY, false), Some(1));
    assert_eq!(streak.credit(&WALLET.to_lowercase(), MONDAY, false), None);
    streak.view(WALLET, MONDAY);
    assert_eq!(*memory.1.lock().unwrap(), 1);
    assert_eq!(streak.credit("0xother", MONDAY, true), Some(1));

    let reloaded = LoginStreak::new(Box::new(memory.clone()));
    assert_eq!(reloaded.view(WALLET, MONDAY + 1).days[1].state, Current);
}

#[test]
fn the_file_store_survives_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("login_streak.json");
    let first = LoginStreak::new(Box::new(FileStreakStore(path.clone())));
    first.credit(WALLET, MONDAY, false);
    let second = LoginStreak::new(Box::new(FileStreakStore(path)));
    assert_eq!(second.credit(WALLET, MONDAY + 1, false), Some(2));
}

#[tokio::test]
async fn a_claim_marks_what_was_granted_and_reports_the_last_failure() {
    let streak = LoginStreak::new(Box::new(Arc::new(Memory::default())));
    for day in MONDAY..MONDAY + 7 {
        streak.credit(WALLET, day, false);
    }
    let mut asked = Vec::new();
    let failure = streak
        .claim(WALLET, &[3, 7], |day| {
            asked.push(day);
            async move {
                if day == 3 {
                    Err((
                        ClaimFailure::Network,
                        "server_unreachable:timeout".to_string(),
                    ))
                } else {
                    Ok(())
                }
            }
        })
        .await;
    assert_eq!(asked, vec![3, 7]);
    assert_eq!(failure, Some(ClaimFailure::Network));
    assert_eq!(streak.claimable(WALLET), vec![3]);

    let retry = streak.claim(WALLET, &[3], |_| async { Ok(()) }).await;
    assert_eq!(retry, None);
    assert!(streak.claimable(WALLET).is_empty());
}

#[test]
fn local_days_follow_the_calendar() {
    let noon = 1_800_000_000 - 1_800_000_000 % 86_400 + 12 * 3_600;
    assert_eq!(local_day(noon + 86_400), local_day(noon) + 1);
    assert_eq!(campaign_for(3).unwrap().name, "LoginStreakD3");
    assert_eq!(campaign_for(7).unwrap().name, "LoginStreakD7");
    assert!(campaign_for(5).is_none());
}

#[test]
fn the_reset_reminder_shows_even_when_it_reuses_an_earlier_reminders_day_number() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 3);
    streak.take_landing_modal(MONDAY + 2);
    // Day 4's reminder, then the player misses it and the next day too.
    assert_eq!(streak.take_landing_modal(MONDAY + 3).unwrap().day, 4);
    let reset = streak.take_landing_modal(MONDAY + 5).unwrap();
    assert_eq!(reset.kind, Kind::LostAfterCheckpoint);
}

#[test]
fn a_reset_already_announced_is_not_celebrated_again_after_the_jump_in() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 3);
    streak.take_landing_modal(MONDAY + 2);
    assert_eq!(
        streak.take_landing_modal(MONDAY + 5).unwrap().kind,
        Kind::LostAfterCheckpoint
    );
    streak.credit(MONDAY + 5);
    assert_eq!(streak.take_landing_modal(MONDAY + 5), None);
}

#[test]
fn an_unannounced_reset_is_celebrated_after_the_jump_in() {
    let mut streak = WalletStreak::default();
    days(&mut streak, MONDAY, 3);
    streak.credit(MONDAY + 5);
    assert_eq!(
        streak.take_landing_modal(MONDAY + 5).unwrap().kind,
        Kind::LostAfterCheckpoint
    );
}
