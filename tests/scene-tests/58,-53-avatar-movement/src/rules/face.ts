import { Vector3 } from '@dcl/sdk/math'
import { alongStick, body, pushOf, yawOf, type Rule } from '../motion'
import { withFall } from './ground'

const SPEED = 5
export const PILLAR = Vector3.create(8, 0, 56)

export const facePillar: Rule = (step) => {
  body.velocity = alongStick(step, pushOf(step) * SPEED)
  return {
    velocity: withFall(step),
    yaw: yawOf(Vector3.subtract(PILLAR, step.player))
  }
}
