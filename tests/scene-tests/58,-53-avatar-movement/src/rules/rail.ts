import { Vector3 } from '@dcl/sdk/math'
import { body, clip, jumpPressed, type Rule } from '../motion'
import { walk } from './ground'

const CENTER = Vector3.create(24, 0, 56)
const RADIUS = 5
export const TRACK_HEIGHT = 4
export const LAP_SECONDS = 9
const MAX_SPEED = 15
const BANK = 15

/** From 0 to 1 around the track, two hills on the way. */
export function trackAt(lap: number): Vector3 {
  const angle = lap * 2 * Math.PI
  return Vector3.create(
    CENTER.x + Math.sin(angle) * RADIUS,
    ((1 - Math.cos(2 * angle)) / 2) * TRACK_HEIGHT,
    CENTER.z - Math.cos(angle) * RADIUS
  )
}
export const STATION = trackAt(0)

let lap: number | null = null
/** Set again once the player walks away from the station. */
let boarding = true

export const rideRail: Rule = (step) => {
  const { player, dt, entered } = step
  if (entered) {
    lap = null
    boarding = true
  }
  const away = Vector3.distance(player, STATION)
  if (away > 1.5) boarding = true
  if (lap === null && boarding && away < 0.8) {
    lap = 0
    boarding = false
  }
  if (lap === null) return walk(step)

  lap += dt / LAP_SECONDS
  if (lap >= 1 || jumpPressed(step)) {
    lap = null
    boarding = false
    body.velocity = Vector3.Zero()
    body.fall = 0
    return walk(step)
  }
  // Toward the point rather than along the track: what one update missed the next one makes up.
  const gap = Vector3.subtract(trackAt(lap), player)
  const speed = Math.min(MAX_SPEED, Vector3.length(gap) / Math.max(dt, 0.001))
  return {
    velocity: Vector3.scale(Vector3.normalize(gap), speed),
    lean: { front: 0, right: -BANK },
    animation: clip('Idle')
  }
}
