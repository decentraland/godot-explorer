import { Vector3 } from '@dcl/sdk/math'
import { body, clip, type Rule } from '../motion'
import { withFall } from './ground'

const TOP_SPEED = 8
const ACCELERATION = 5
const BRAKING = 12
/** Radians per second. */
const TURN = 2
export const LEAN_IN_TURN = 30
const LEAN_WITH_SPEED = 12
/** Share of the way to the new lean per second. */
const LEAN_RATE = 6
/** Two turns of a wheel of 0.33 m. */
const METRES_PER_CLIP = 2 * 2 * Math.PI * 0.33

let lean = { front: 0, right: 0 }

export const ride: Rule = (step) => {
  const { stick, dt, entered } = step
  if (entered) lean = { front: 0, right: 0 }
  const speed = Math.hypot(body.velocity.x, body.velocity.z)
  const change = stick.y >= 0 ? stick.y * ACCELERATION : stick.y * BRAKING
  const next = Math.min(TOP_SPEED, Math.max(0, speed + change * dt))
  const pace = next / TOP_SPEED
  body.yaw += stick.x * TURN * Math.min(1, pace * 2) * dt
  body.velocity = Vector3.create(
    Math.sin(body.yaw) * next,
    0,
    Math.cos(body.yaw) * next
  )

  const follow = Math.min(1, LEAN_RATE * dt)
  const front = Math.sign(next - speed) * LEAN_WITH_SPEED
  lean = {
    front: lean.front + (front - lean.front) * follow,
    right: lean.right + (stick.x * pace * LEAN_IN_TURN - lean.right) * follow
  }
  return {
    velocity: withFall(step),
    yaw: body.yaw,
    lean,
    // One turn of the pedals and two of the wheels, that go with the ground.
    animation: clip('Ride', { speed: next / METRES_PER_CLIP })
  }
}
