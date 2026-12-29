import { InputAction, inputSystem } from '@dcl/sdk/ecs'
import { Vector3, type Quaternion } from '@dcl/sdk/math'
import { type MovementAnimation } from '@dcl/ecs/dist/components/generated/pb/decentraland/sdk/components/avatar_movement.gen'
import { type Stick } from './movement'

/** What a mode reads in an update. */
export type Step = {
  dt: number
  stick: Stick
  camera: Quaternion
  player: Vector3
  /** The feet are on something. */
  grounded: boolean
}

/** What it makes of it. Null leaves the player to the explorer. */
export type Motion = {
  velocity: Vector3
  /** Degrees clockwise from north. */
  yaw: number
  animation?: MovementAnimation
} | null

/** Goes on from one mode to the next. */
export const body = { velocity: Vector3.Zero(), yaw: 0 }

const DEGREES = 180 / Math.PI

export const yawOf = ({ x, z }: Vector3): number => Math.atan2(x, z) * DEGREES

/** Where the stick points on the ground, as long as its push. */
export function alongStick({ stick, camera }: Step): Vector3 {
  const push = Math.hypot(stick.x, stick.y)
  if (push === 0) return Vector3.Zero()
  const forward = Vector3.rotate(Vector3.Forward(), camera)
  const heading =
    Math.atan2(forward.x, forward.z) + Math.atan2(stick.x, stick.y)
  return Vector3.create(Math.sin(heading) * push, 0, Math.cos(heading) * push)
}

/** Moves `from` toward `to` by at most `step`. */
export function approach(from: number, to: number, step: number): number {
  return from + Math.max(-step, Math.min(step, to - from))
}

/** Turns `from` toward `to` the short way by at most `step` degrees. */
export function turnToward(from: number, to: number, step: number): number {
  const gap = ((((to - from + 180) % 360) + 360) % 360) - 180
  return from + Math.max(-step, Math.min(step, gap))
}

export const rises = (): boolean => inputSystem.isPressed(InputAction.IA_JUMP)
/** E, and not Shift: a phone's joystick sprints at its edge. */
export const sinks = (): boolean =>
  inputSystem.isPressed(InputAction.IA_PRIMARY)
