import {
  DayState,
  StreakDebugAction,
  StreakModalKind,
  type StreakDay,
} from '../native';
import type { StreakApi } from '../api/streak';

const JACKET =
  'urn:decentraland:matic:collections-v2:0x1deef521ef44172a0dfdce268e30751f05510ca8:1';

/** A streak that Dev Tools walks up to the day 3 reward. Hidden until then, so the Discover previews
 * keep the frames they were drawn from; nothing outlives the process. */
export function createMockStreak(): StreakApi {
  let shown = false;
  let progress = 0;
  let claimed = false;
  const claimable = () => (progress >= 3 && !claimed ? [3] : []);
  const days = (): StreakDay[] =>
    [1, 2, 3, 4, 5, 6, 7].map(day => {
      const reward = day === 3 || day === 7;
      if (day === 3 && claimed) {
        return { reward, state: DayState.Claimed };
      }
      if (day <= progress) {
        return {
          reward,
          state: reward ? DayState.CurrentCompleted : DayState.Completed,
        };
      }
      return {
        reward,
        state: day === progress + 1 ? DayState.Current : DayState.Empty,
      };
    });
  return {
    streakView: () => ({
      visible: shown,
      days: days(),
      completed: false,
      claimable: claimable(),
    }),
    streakModal: () => ({
      kind:
        claimable().length > 0
          ? StreakModalKind.ClaimCheckpoint
          : progress === 0
          ? StreakModalKind.Welcome
          : StreakModalKind.Progress,
      day: progress + 1,
      days: days(),
      completed: false,
      rewards: [{ day: 3, urn: JACKET }],
      rewardsClaimed: claimed,
      claimable: claimable(),
    }),
    streakLandingModal: () => undefined,
    streakRequeueLanding: () => {},
    streakClaim: async () => {
      claimed = true;
      return undefined;
    },
    streakDebug: action => {
      shown = true;
      if (action === StreakDebugAction.Reset) {
        progress = 0;
        claimed = false;
      } else if (action === StreakDebugAction.RewindDay) {
        progress = Math.max(progress - 1, 0);
        claimed = claimed && progress >= 3;
      } else {
        progress = Math.min(progress + 1, 7);
      }
    },
  };
}
