import { DayState, StreakModalKind, type StreakDay } from '../core/native';
import type { StreakDayState } from '@dcl/ui-native';
import { plural, t } from '../i18n';
import type { StreakModal } from '../core/native';

const DAY_STATES: Record<DayState, StreakDayState['state']> = {
  [DayState.Empty]: 'empty',
  [DayState.Current]: 'current',
  [DayState.Completed]: 'completed',
  [DayState.CurrentCompleted]: 'current-completed',
  [DayState.Claimed]: 'claimed',
  [DayState.CompletedClaimed]: 'completed-claimed',
};

/** The core's row as `Streak/Day` states. */
export const streakDays = (days: StreakDay[]): StreakDayState[] =>
  days.map(
    day =>
      ({
        reward: day.reward,
        state: DAY_STATES[day.state],
      } as StreakDayState),
  );

export type StreakCopy = {
  title: string;
  body?: string;
  highlight?: string;
  lead?: string;
};

export function streakCopy({ kind, day }: StreakModal): StreakCopy {
  const days = plural('STREAK_DAYS_TITLE', day, { day });
  switch (kind) {
    case StreakModalKind.Welcome:
      return {
        title: t('STREAK_WELCOME_TITLE'),
        body: t('STREAK_WELCOME_BODY'),
        highlight: t('STREAK_WELCOME_HIGHLIGHT'),
      };
    case StreakModalKind.Progress:
      return {
        title: days,
        body: t('STREAK_PROGRESS_BODY'),
        highlight: t('STREAK_PROGRESS_HIGHLIGHT'),
      };
    case StreakModalKind.ProgressFinal:
      return { title: days, body: t('STREAK_PROGRESS_FINAL_BODY') };
    case StreakModalKind.LastDay:
      return { title: days, body: t('STREAK_LAST_DAY_BODY') };
    case StreakModalKind.Lost:
      return {
        title: t('STREAK_LOST_TITLE'),
        body: t('STREAK_LOST_BODY'),
        highlight: t('STREAK_LOST_HIGHLIGHT'),
      };
    case StreakModalKind.LostAfterCheckpoint:
      return {
        title: t('STREAK_LOST_TITLE'),
        body: t('STREAK_LOST_LATE_BODY'),
      };
    case StreakModalKind.ClaimCheckpoint:
      return { title: t('STREAK_CLAIM_DAY_3_TITLE') };
    case StreakModalKind.ClaimBoth:
      return {
        title: t('STREAK_COMPLETE_TITLE'),
        lead: t('STREAK_COMPLETE_LEAD'),
        body: t('STREAK_BOTH_BODY'),
      };
    default:
      return {
        title: t('STREAK_COMPLETE_TITLE'),
        lead: t('STREAK_COMPLETE_LEAD'),
        body: t('STREAK_FINAL_BODY'),
      };
  }
}

/** The modal's "Screen Viewed" name, as 1.x reports it. */
export function streakScreen(kind: StreakModalKind): string {
  switch (kind) {
    case StreakModalKind.Welcome:
      return 'LOGIN_STREAK_WELCOME_SHOW';
    case StreakModalKind.Progress:
    case StreakModalKind.ProgressFinal:
    case StreakModalKind.LastDay:
      return 'LOGIN_STREAK_PROGRESS_SHOW';
    case StreakModalKind.Lost:
    case StreakModalKind.LostAfterCheckpoint:
      return 'LOGIN_STREAK_LOST_SHOW';
    default:
      return 'LOGIN_STREAK_COMPLETE_SHOW';
  }
}

export const isClaimKind = (kind: StreakModalKind): boolean =>
  kind === StreakModalKind.ClaimCheckpoint ||
  kind === StreakModalKind.ClaimFinal ||
  kind === StreakModalKind.ClaimBoth ||
  kind === StreakModalKind.Complete;
