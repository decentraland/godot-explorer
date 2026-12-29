import { InputAction, Transform, engine, inputSystem } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { body, yawOf, type Motion, type Step } from './body'
import { jet } from './jetpack'
import { climb } from './ladder'
import {
  AvatarMovement,
  movementInfo,
  type MovementInfo,
  type Stick
} from './movement'
import { swim } from './pool'

/** The first one that takes the player moves it. The ladder goes before the water: nobody has to
 * reach the bottom to leave. */
const MODES: Array<[string, (step: Step) => Motion]> = [
  ['jetpack', jet],
  ['ladder', climb],
  ['water', swim]
]

let mode: string | null = null

/** What moves the player now, null while the explorer does. */
export const currentMode = (): string | null => mode

function readStick(info: MovementInfo): Stick {
  if (info.moveStick !== undefined) return info.moveStick
  const key = (action: InputAction): number =>
    inputSystem.isPressed(action) ? 1 : 0
  const x = key(InputAction.IA_RIGHT) - key(InputAction.IA_LEFT)
  const y = key(InputAction.IA_FORWARD) - key(InputAction.IA_BACKWARD)
  const length = Math.max(1, Math.hypot(x, y))
  return { x: x / length, y: y / length }
}

/** Something stopped the player short of what it asked for. */
const stopped = (asked: number, got: number): boolean =>
  Math.abs(asked) > 0.05 && got / asked < 0.5

/** Goes on from how the player moved, whoever moved it. */
function readBody(info: MovementInfo): void {
  const got = info.actualVelocity ?? Vector3.Zero()
  const asked = info.requestedVelocity
  if (mode === null || asked === undefined) {
    body.velocity = Vector3.create(got.x, got.y, got.z)
    return
  }
  const { x, y, z } = body.velocity
  body.velocity = Vector3.create(
    stopped(asked.x, got.x) ? got.x : x,
    stopped(asked.y, got.y) ? got.y : y,
    stopped(asked.z, got.z) ? got.z : z
  )
}

function driveSystem(): void {
  const info = movementInfo()
  const player = Transform.getOrNull(engine.PlayerEntity)
  const camera = Transform.getOrNull(engine.CameraEntity)
  if (info === null || player === null || camera === null) return

  readBody(info)
  body.yaw = yawOf(Vector3.rotate(Vector3.Forward(), player.rotation))
  const asked = info.requestedVelocity?.y ?? 0
  const step: Step = {
    dt: info.stepTime,
    stick: readStick(info),
    camera: camera.rotation,
    player: player.position,
    grounded:
      player.position.y < 0.01 ||
      (asked < 0 && stopped(asked, info.actualVelocity?.y ?? 0))
  }
  for (const [name, rule] of MODES) {
    const motion = rule(step)
    if (motion === null) continue
    mode = name
    AvatarMovement.createOrReplace(engine.PlayerEntity, {
      velocity: motion.velocity,
      // Counter-clockwise from above, against the SDK's own angles.
      orientation: ((-motion.yaw % 360) + 360) % 360,
      groundDirection: Vector3.Down(),
      animation: motion.animation
    })
    return
  }
  if (mode !== null) AvatarMovement.deleteFrom(engine.PlayerEntity)
  mode = null
}

export function startDriving(): void {
  engine.addSystem(driveSystem)
}
