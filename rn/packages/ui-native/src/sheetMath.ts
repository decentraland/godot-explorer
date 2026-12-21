export type Snap = 'peek' | 'half' | 'full';
export type SnapHeights = Record<Snap, number>;

/** `peek` is dp; `half` and `full` are fractions of the container height. */
export type SnapConfig = { peek: number; half: number; full: number };

export const DEFAULT_SNAP_CONFIG: SnapConfig = { peek: 72, half: 0.6, full: 1 };

const ORDER: Snap[] = ['peek', 'half', 'full'];

export function snapHeights(
  containerHeight: number,
  config: SnapConfig = DEFAULT_SNAP_CONFIG,
): SnapHeights {
  return {
    peek: config.peek,
    half: Math.round(containerHeight * config.half),
    full: Math.round(containerHeight * config.full),
  };
}

/** The swipe that changes a snap: 1.x's 50 px. */
export const SWIPE_DP = 25;

/** The snap a finger-lifted swipe of `dy` dp (down positive) goes to: one step up or down, and none for a short move. */
export function swipedSnap(from: Snap, dy: number): Snap {
  const at = ORDER.indexOf(from);
  if (dy <= -SWIPE_DP) {
    return ORDER[Math.min(ORDER.length - 1, at + 1)];
  }
  if (dy >= SWIPE_DP) {
    return ORDER[Math.max(0, at - 1)];
  }
  return from;
}
