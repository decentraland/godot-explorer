import { Transform } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import {
  alongStick,
  body,
  clip,
  jumpPressed,
  type Rule,
  type Step
} from '../motion'
import { CLIFF, cliff } from '../playground'
import { walk } from './ground'

const UP_SPEED = 3
const SIDE_SPEED = 2
/** Presses the player against the wall. */
const HOLD_SPEED = 1
/** From the player's middle to the wall. */
const REACH = 0.6
const LET_GO = Vector3.create(0, 2, -6)

let climbing = false

function reaches({ player }: Step): boolean {
  const gap = CLIFF.south - player.z
  const aside = Math.abs(player.x - Transform.get(cliff).position.x)
  return (
    gap > 0 &&
    gap < REACH &&
    aside < CLIFF.width / 2 &&
    player.y < CLIFF.height + 0.1
  )
}

export const climb: Rule = (step) => {
  const { stick, player, entered } = step
  if (entered || !reaches(step)) climbing = false
  else if (alongStick(step, 1).z > 0.5) climbing = true
  if (climbing && player.y < 0.05 && stick.y < 0) climbing = false
  if (climbing && jumpPressed(step)) {
    climbing = false
    body.push = LET_GO
  }
  if (!climbing) return walk(step)

  body.velocity = Vector3.Zero()
  body.fall = 0
  return {
    velocity: Vector3.create(
      stick.x * SIDE_SPEED,
      stick.y * UP_SPEED,
      HOLD_SPEED
    ),
    yaw: 0,
    // Down is the same clip backwards, and it stands still when the player does.
    animation: clip('Climb', { speed: stick.y !== 0 ? stick.y : stick.x }),
    ground: Vector3.Forward()
  }
}
