import { Material, MaterialTransparencyMode } from '@dcl/sdk/ecs'
import { Color4, Vector3 } from '@dcl/sdk/math'
import {
  alongStick,
  body,
  rises,
  sinks,
  turnToward,
  yawOf,
  type Motion,
  type Step
} from './body'
import { box } from './build'

export const POOL = { x: 32, z: 24, size: 20, walls: 10.25 }
/** The water ends here for the swimmer, whose head is out of it. */
export const SURFACE = 8.5
export const SWIM_CLIP = 'assets/animations/swim.glb'
const WATER_LOOKS = 9.1

const SWIM_SPEED = 8.18
const SPEED_UP_SECONDS = 0.25
const TURN_SPEED = 360
const GRAVITY = 10
const BUOYANCY = 12
const PADDLE = 12
const DRAG = 3
const TOP_RISE = 3
/** The clip goes on for this long out of the water: the waves of the surface would start it over. */
const CLIP_SECONDS = 0.25

let sinceWater = Infinity

export function buildPool(): void {
  const { x, z, size, walls } = POOL
  const water = box(
    Vector3.create(x, WATER_LOOKS / 2, z),
    Vector3.create(size, WATER_LOOKS, size),
    Color4.Blue(),
    false
  )
  Material.setPbrMaterial(water, {
    albedoColor: Color4.create(0, 0.2, 1, 0.4),
    transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
  })
  for (const side of [-1, 1]) {
    box(
      Vector3.create(x + (side * size) / 2, walls / 2, z),
      Vector3.create(0.1, walls, size),
      Color4.Yellow(),
      true
    )
    box(
      Vector3.create(x, walls / 2, z + (side * size) / 2),
      Vector3.create(size, walls, 0.1),
      Color4.Yellow(),
      true
    )
  }
}

function inWater({ x, y, z }: Vector3): boolean {
  const reach = POOL.size / 2
  return (
    y < SURFACE && Math.abs(x - POOL.x) < reach && Math.abs(z - POOL.z) < reach
  )
}

export function swim(step: Step): Motion {
  const { dt, player } = step
  const wet = inWater(player)
  sinceWater = wet ? 0 : sinceWater + dt
  if (sinceWater >= CLIP_SECONDS) return null

  const wanted = Vector3.scale(alongStick(step), SWIM_SPEED)
  const { x, y, z } = body.velocity
  if (Vector3.length(wanted) > 0)
    body.yaw = turnToward(body.yaw, yawOf(wanted), TURN_SPEED * dt)
  if (wet) {
    const most = (SWIM_SPEED / SPEED_UP_SECONDS) * dt
    const change = Vector3.subtract(wanted, Vector3.create(x, 0, z))
    const share = Math.min(1, most / Math.max(Vector3.length(change), 1e-6))
    const lift =
      BUOYANCY - GRAVITY + (rises() ? PADDLE : 0) - (sinks() ? PADDLE : 0)
    const kept = Math.exp(-DRAG * dt)
    body.velocity = Vector3.create(
      (x + change.x * share) * kept,
      Math.min(TOP_RISE, (y + lift * dt) * kept),
      (z + change.z * share) * kept
    )
  } else body.velocity = Vector3.create(x, y - GRAVITY * dt, z)

  return {
    velocity: body.velocity,
    yaw: body.yaw,
    animation: {
      src: SWIM_CLIP,
      loop: true,
      speed: Math.max(0.3, Vector3.length(body.velocity) / 2),
      idle: false,
      transitionSeconds: 0.4,
      sounds: []
    }
  }
}
