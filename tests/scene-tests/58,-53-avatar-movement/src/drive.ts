import { InputAction, Transform, engine, inputSystem } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { body, yawOf, type Motion, type Rule, type Step } from './motion'
import {
  AvatarMovement,
  movementInfo,
  type MovementInfo,
  type Stick
} from './movement'
import { fly } from './rules/air'
import { ride } from './rules/bike'
import { climb } from './rules/climb'
import { playClip } from './rules/clips'
import { dash } from './rules/dash'
import { facePillar } from './rules/face'
import { moonwalk, slideOnIce, walk } from './rules/ground'
import { rideRail } from './rules/rail'
import { zoneAt, type Zone, type ZoneName } from './zones'

const RULES: Record<ZoneName, Rule> = {
  stick: walk,
  ice: slideOnIce,
  fly,
  course: walk,
  bike: ride,
  climb,
  clips: playClip,
  face: facePillar,
  rail: rideRail,
  moon: moonwalk,
  dash
}

// A push fades as in the explorer's own controller (Unity's rules).
const PUSH_DRAG = 1.5
const PUSH_GROUND_DRAG = 4

let zone: Zone | null = null

/** The zone whose rules move the player now, null while the explorer's controller does. */
export function drivingZone(): Zone | null {
  return zone
}

function readStick(info: MovementInfo): Stick {
  if (info.moveStick !== undefined) return info.moveStick
  const key = (action: InputAction): number =>
    inputSystem.isPressed(action) ? 1 : 0
  const x = key(InputAction.IA_RIGHT) - key(InputAction.IA_LEFT)
  const y = key(InputAction.IA_FORWARD) - key(InputAction.IA_BACKWARD)
  const length = Math.max(1, Math.hypot(x, y))
  return { x: x / length, y: y / length }
}

function takeOver(info: MovementInfo): void {
  const actual = info.actualVelocity ?? Vector3.Zero()
  body.velocity = Vector3.create(actual.x, 0, actual.z)
  body.fall = actual.y
  body.push = Vector3.Zero()
}

/** The engine reports the pushes and leaves it to the scene that drives to add them. */
function addPushes({ info, dt, grounded }: Step): void {
  const { x, y, z } = body.push
  // Landing ends a push upwards: what is left of it would keep the feet off the ground.
  const left = Vector3.create(x, grounded ? Math.min(y, 0) : y, z)
  const force = info.legacyForce ?? Vector3.Zero()
  body.push = Vector3.scale(
    Vector3.add(left, Vector3.scale(force, dt)),
    Math.exp(-(PUSH_DRAG + (grounded ? PUSH_GROUND_DRAG : 0)) * dt)
  )
  const impulse = info.legacyImpulse
  if (impulse === undefined) return
  body.push = Vector3.add(body.push, impulse)
  if (impulse.y > 0) body.fall = Math.max(body.fall, 0)
}

/** It rose less than it asked for: the head hit something. */
function stopAtCeiling(info: MovementInfo): void {
  const requested = info.requestedVelocity?.y ?? 0
  if (requested < 0.5 || (info.actualVelocity?.y ?? 0) > requested / 2) return
  body.fall = Math.min(body.fall, 0)
  body.push = Vector3.create(body.push.x, Math.min(body.push.y, 0), body.push.z)
}

function write({ velocity, yaw, lean, animation, ground }: Motion): void {
  if (yaw !== undefined) body.yaw = yaw
  else if (Math.hypot(velocity.x, velocity.z) > 0.2) body.yaw = yawOf(velocity)
  // Written in every update: one that leaves it alone lets go of the player.
  AvatarMovement.createOrReplace(engine.PlayerEntity, {
    velocity: Vector3.add(velocity, body.push),
    // Counter-clockwise from above, against the SDK's own angles.
    orientation: (360 - (body.yaw * 180) / Math.PI) % 360,
    groundDirection: ground ?? Vector3.Down(),
    // Both count against the hands of the clock too: back and to the left.
    tiltPitch: lean !== undefined ? -lean.front : undefined,
    tiltRoll: lean !== undefined ? -lean.right : undefined,
    animation
  })
}

function driveSystem(): void {
  const info = movementInfo()
  const player = Transform.getOrNull(engine.PlayerEntity)
  const camera = Transform.getOrNull(engine.CameraEntity)
  if (info === null || player === null || camera === null) return

  const next = zoneAt(player.position)
  if (next === null) {
    // Without the component the player goes back to the explorer's controller.
    if (zone !== null) AvatarMovement.deleteFrom(engine.PlayerEntity)
    zone = null
    return
  }
  if (zone === null) takeOver(info)
  // Read back and not kept: the ground may have turned the player.
  body.yaw = yawOf(Vector3.rotate(Vector3.Forward(), player.rotation))

  // It fell less than it asked for: something holds it.
  const requested = info.requestedVelocity?.y ?? 0
  const step: Step = {
    info,
    dt: info.stepTime,
    stick: readStick(info),
    camera: camera.rotation,
    player: player.position,
    grounded:
      requested < -0.01 && (info.actualVelocity?.y ?? 0) > requested * 0.9,
    entered: zone !== next
  }
  zone = next
  stopAtCeiling(info)
  addPushes(step)
  write(RULES[zone.name](step))
}

export function startDriving(): void {
  engine.addSystem(driveSystem)
}
