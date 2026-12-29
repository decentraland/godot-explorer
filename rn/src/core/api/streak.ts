import type * as Native from '../native';

/** The 7-day login streak: the core counts the days and claims the rewards; the shell draws them. */
export type StreakApi = Pick<
  typeof Native,
  | 'streakView'
  | 'streakModal'
  | 'streakLandingModal'
  | 'streakRequeueLanding'
  | 'streakClaim'
  | 'streakDebug'
>;
