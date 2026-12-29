import { Vector3 } from '@dcl/sdk/math'
import { body, clip, type Rule } from '../motion'
import { walk } from './ground'

/** Over the 50 m/s that the client gives at most. */
const ASKED_SPEED = 80
const SECONDS = 0.8

let left = 0

export function startDash(): void {
  left = SECONDS
}

export const dash: Rule = (step) => {
  if (left <= 0) return walk(step)
  left -= step.dt
  body.velocity = Vector3.Zero()
  body.fall = 0
  return {
    velocity: Vector3.create(0, 0, ASKED_SPEED),
    yaw: 0,
    animation: clip('Run')
  }
}
