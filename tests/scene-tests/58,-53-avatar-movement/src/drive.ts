import {
  InputAction,
  PointerEventType,
  Transform,
  engine,
  inputSystem
} from '@dcl/sdk/ecs'
import { type Quaternion, Vector3 } from '@dcl/sdk/math'
import {
  AvatarMovement,
  movementInfo,
  type MovementInfo,
  type Stick
} from './movement'
import { zoneAt, type ZoneName } from './zones'

export const WALK_SPEED = 1.5
export const JOG_SPEED = 8
export const RUN_SPEED = 10
export const FLY_SPEED = 9
const ICE_ACCELERATION = 5
const ICE_BRAKING = 1.5
const FLY_ACCELERATION = 12
const GRAVITY = 10
const JUMP_SPEED = 5
/** Keeps the feet on slopes and on the platform. */
const STICK_TO_GROUND = -5
// A push fades as in the explorer's own controller (Unity's rules).
const PUSH_DRAG = 1.5
const PUSH_GROUND_DRAG = 4

let zone: ZoneName | null = null
let velocity = Vector3.Zero()
let push = Vector3.Zero()
let fall = 0
let yaw = 0

/** The zone whose rules move the player now, null while the explorer's controller does. */
export function drivingZone(): ZoneName | null {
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

/** Moves `from` toward `to` by at most `step`. */
function approach(from: Vector3, to: Vector3, step: number): Vector3 {
  const gap = Vector3.subtract(to, from)
  const length = Vector3.length(gap)
  return length <= step
    ? to
    : Vector3.add(from, Vector3.scale(gap, step / length))
}

function takeOver(info: MovementInfo): void {
  const actual = info.actualVelocity ?? Vector3.Zero()
  velocity = Vector3.create(actual.x, 0, actual.z)
  fall = actual.y
  push = Vector3.Zero()
  const forward = Vector3.rotate(
    Vector3.Forward(),
    Transform.get(engine.PlayerEntity).rotation
  )
  yaw = Math.atan2(forward.x, forward.z)
}

/** The engine reports the pushes and leaves it to the scene that drives to add them. */
function addPushes(info: MovementInfo, grounded: boolean): void {
  const dt = info.stepTime
  const force = info.legacyForce ?? Vector3.Zero()
  push = Vector3.add(push, Vector3.scale(force, dt))
  push = Vector3.scale(
    push,
    Math.exp(-(PUSH_DRAG + (grounded ? PUSH_GROUND_DRAG : 0)) * dt)
  )
  const impulse = info.legacyImpulse
  if (impulse === undefined) return
  push = Vector3.add(push, impulse)
  if (impulse.y > 0) fall = Math.max(fall, 0)
}

function fly(stick: Stick, camera: Quaternion, dt: number): Vector3 {
  const direction = Vector3.rotate(Vector3.create(stick.x, 0, stick.y), camera)
  velocity = approach(
    velocity,
    Vector3.scale(direction, FLY_SPEED),
    FLY_ACCELERATION * dt
  )
  fall = 0
  return velocity
}

/** The touch joystick sprints when it is held at its edge, as the explorer's controller does. */
function groundSpeed(push: number): number {
  return inputSystem.isPressed(InputAction.IA_MODIFIER)
    ? RUN_SPEED
    : WALK_SPEED + (JOG_SPEED - WALK_SPEED) * push
}

function walk(
  stick: Stick,
  camera: Quaternion,
  info: MovementInfo,
  grounded: boolean
): Vector3 {
  const dt = info.stepTime
  const size = Math.hypot(stick.x, stick.y)
  const forward = Vector3.rotate(Vector3.Forward(), camera)
  const heading =
    Math.atan2(forward.x, forward.z) + Math.atan2(stick.x, stick.y)
  const speed = size > 0 ? groundSpeed(size) : 0
  const wanted = Vector3.create(
    Math.sin(heading) * speed,
    0,
    Math.cos(heading) * speed
  )
  if (zone === 'ice')
    velocity = approach(
      velocity,
      wanted,
      (size > 0 ? ICE_ACCELERATION : ICE_BRAKING) * dt
    )
  else velocity = wanted

  if (grounded && fall <= 0) fall = 0
  if (
    grounded &&
    inputSystem.isTriggered(InputAction.IA_JUMP, PointerEventType.PET_DOWN)
  )
    fall = JUMP_SPEED
  else if (!grounded) fall -= GRAVITY * dt

  const rises = fall + push.y > 0
  return Vector3.create(
    velocity.x,
    grounded && !rises ? STICK_TO_GROUND : fall,
    velocity.z
  )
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
  zone = next

  // It fell less than it asked for: something holds it.
  const requested = info.requestedVelocity?.y ?? 0
  const grounded =
    requested < -0.01 && (info.actualVelocity?.y ?? 0) > requested * 0.9
  addPushes(info, grounded)
  const stick = readStick(info)
  const own =
    zone === 'fly'
      ? fly(stick, camera.rotation, info.stepTime)
      : walk(stick, camera.rotation, info, grounded)
  if (Math.hypot(own.x, own.z) > 0.2) yaw = Math.atan2(own.x, own.z)

  // Written in every update: one that leaves it alone lets go of the player.
  AvatarMovement.createOrReplace(engine.PlayerEntity, {
    velocity: Vector3.add(own, push),
    // Counter-clockwise from above, against the SDK's own angles.
    orientation: (360 - (yaw * 180) / Math.PI) % 360,
    groundDirection: Vector3.Down()
  })
}

export function startDriving(): void {
  engine.addSystem(driveSystem)
}
