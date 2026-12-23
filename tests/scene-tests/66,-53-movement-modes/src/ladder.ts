import { Color4, Vector3 } from '@dcl/sdk/math'
import { alongStick, body, rises, type Motion, type Step } from './body'
import { box } from './build'
import { POOL } from './pool'

/** Both faces of the pool's west wall. */
export const LADDER = { x: POOL.x - POOL.size / 2, z: POOL.z, width: 1.2 }
export const CLIMB_CLIP = 'assets/animations/climb.glb'
const SPEED = 3
/** From the wall to the player's middle. */
const REACH = 0.7

export function buildLadder(): void {
  for (let y = 1; y < POOL.walls; y += 0.5)
    box(
      Vector3.create(LADDER.x, y, LADDER.z),
      Vector3.create(0.35, 0.1, LADDER.width),
      Color4.create(1, 0.5, 0, 1),
      false
    )
}

let holding = false

/** Pushing against the wall grabs it. From there the push goes up, and away from the wall down. */
export function climb(step: Step): Motion {
  const { player, grounded } = step
  const side = player.x > LADDER.x ? 1 : -1
  const reaches =
    Math.abs(player.x - LADDER.x) < REACH &&
    Math.abs(player.z - LADDER.z) < LADDER.width / 2 + 0.2 &&
    player.y < POOL.walls
  const push = -side * alongStick(step).x
  if (push > 0.1) holding = true
  if (!reaches || rises() || (push <= 0 && grounded)) holding = false
  if (!holding) return null

  body.yaw = -side * 90
  body.velocity = Vector3.create(0, push * SPEED, 0)
  // The hold against the wall is what takes the player over its top.
  return {
    velocity: Vector3.add(body.velocity, Vector3.create(-side, 0, 0)),
    yaw: body.yaw,
    // Backwards on the way down, and still when the player is.
    animation: {
      src: CLIMB_CLIP,
      loop: true,
      speed: push * 2,
      idle: false,
      sounds: []
    }
  }
}
