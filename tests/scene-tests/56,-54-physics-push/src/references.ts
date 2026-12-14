// Legacy pushes (`vector`) follow the Unity explorer's rules: these references are those rules
// stepped at Unity's 50 Hz. Physics pushes (`physics_vector`, dcl-one#4496) make one ballistic
// speed under plain gravity that fades with τ = 2/3 s while it rises: these are its closed form.
const G = 10
const TAU = 2 / 3

/** Peak of a legacy impulse of 10 on a standing player (m). */
export const LEGACY_IMPULSE_10_PEAK = 2.25
/** Peak of a physics impulse of 10 on a standing player (m). */
export const PHYSICS_IMPULSE_10_PEAK = TAU * 10 - G * TAU * TAU * Math.log(1 + 10 / (G * TAU))
/** Climb of a standing player under a legacy force of 40 N, 4g (m/s). */
export const LEGACY_FORCE_40_CLIMB = 0.6
/** Drift of a standing player under a legacy force of 30 N, between g and 4g (m/s). */
export const LEGACY_FORCE_30_CLIMB = 0.2
/** Climb a physics force of 20 N settles at: (F - g) τ (m/s). */
export const PHYSICS_FORCE_20_CLIMB = (20 - G) * TAU
