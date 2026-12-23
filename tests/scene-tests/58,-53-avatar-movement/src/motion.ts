import {
  AssetLoad,
  InputAction,
  PointerEventType,
  engine,
  inputSystem
} from '@dcl/sdk/ecs'
import { Vector3, type Quaternion } from '@dcl/sdk/math'
import { type MovementAnimation } from '@dcl/ecs/dist/components/generated/pb/decentraland/sdk/components/avatar_movement.gen'
import { type MovementInfo, type Stick } from './movement'

/** What a rule reads in an update. */
export type Step = {
  info: MovementInfo
  /** Seconds the velocity is applied for. */
  dt: number
  stick: Stick
  camera: Quaternion
  player: Vector3
  grounded: boolean
  /** The first update in the zone. */
  entered: boolean
}

/** What a rule makes of it. */
export type Motion = {
  velocity: Vector3
  /** Radians clockwise from north; without it the avatar faces where it goes. */
  yaw?: number
  /** Degrees, to the front and to the right. */
  lean?: { front: number; right: number }
  animation?: MovementAnimation
  /** Where the surface that carries the player is; down without it. */
  ground?: Vector3
}

export type Rule = (step: Step) => Motion

/** Goes on from one update, and one zone, to the next. */
export const body = {
  /** What the scene wants, along the ground unless it flies. */
  velocity: Vector3.Zero(),
  /** Vertical speed of the jumps and falls. */
  fall: 0,
  /** What the pushes on the player left. */
  push: Vector3.Zero(),
  yaw: 0
}

/** Moves `from` toward `to` by at most `step`. */
export function approach(from: Vector3, to: Vector3, step: number): Vector3 {
  const gap = Vector3.subtract(to, from)
  const length = Vector3.length(gap)
  return length <= step
    ? to
    : Vector3.add(from, Vector3.scale(gap, step / length))
}

export function pushOf({ stick }: Step): number {
  return Math.hypot(stick.x, stick.y)
}

/** Radians clockwise from north. */
export function yawOf(direction: Vector3): number {
  return Math.atan2(direction.x, direction.z)
}

/** The velocity along the ground toward where the stick points on the screen. */
export function alongStick(step: Step, speed: number): Vector3 {
  if (pushOf(step) === 0) return Vector3.Zero()
  const heading =
    yawOf(Vector3.rotate(Vector3.Forward(), step.camera)) +
    Math.atan2(step.stick.x, step.stick.y)
  return Vector3.create(Math.sin(heading) * speed, 0, Math.cos(heading) * speed)
}

/** The scene has to honour what a scene switched off: the engine still sends the button. */
export function jumpPressed({ info }: Step): boolean {
  const mode = info.activeInputModifier?.mode
  const disabled =
    mode?.$case === 'standard' &&
    (mode.standard.disableAll === true || mode.standard.disableJump === true)
  return (
    !disabled &&
    inputSystem.isTriggered(InputAction.IA_JUMP, PointerEventType.PET_DOWN)
  )
}

/** The files in assets/clips. */
const CLIPS = [
  'Climb',
  'DoubleJump_Base',
  'Gliding_AvatarForwardRig',
  'Idle',
  'Jump_Fall_Loop',
  'Jump_Mid',
  'Ride',
  'Run',
  'Slide',
  'Walk'
] as const
export type ClipName = (typeof CLIPS)[number]

const clipFile = (name: ClipName): string => `assets/clips/${name}.glb`

/** A clip that loads when it first plays shows the client's own animation until then. */
export function preloadClips(): void {
  AssetLoad.create(engine.addEntity(), { assets: CLIPS.map(clipFile) })
}

export function clip(
  name: ClipName,
  change: Partial<MovementAnimation> = {}
): MovementAnimation {
  return {
    src: clipFile(name),
    loop: true,
    speed: 1,
    idle: false,
    sounds: [],
    ...change
  }
}
