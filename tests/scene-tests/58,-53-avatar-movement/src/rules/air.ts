import { Vector3 } from '@dcl/sdk/math'
import { approach, body, type Rule } from '../motion'

const FLY_SPEED = 9
const FLY_ACCELERATION = 12

export const fly: Rule = ({ stick, camera, dt }) => {
  const direction = Vector3.rotate(Vector3.create(stick.x, 0, stick.y), camera)
  body.velocity = approach(
    body.velocity,
    Vector3.scale(direction, FLY_SPEED),
    FLY_ACCELERATION * dt
  )
  body.fall = 0
  return { velocity: body.velocity }
}
