import { InputAction, inputSystem } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import {
  alongStick,
  approach,
  body,
  clip,
  jumpPressed,
  pushOf,
  type ClipName,
  type Rule,
  type Step
} from '../motion'

export const WALK_SPEED = 1.5
export const JOG_SPEED = 8
export const RUN_SPEED = 10
const ICE_ACCELERATION = 5
const ICE_BRAKING = 1.5
/** Keeps the feet on slopes and on the platforms. */
const STICK_TO_GROUND = -5
/** How long the feet are let go when something stops them: held down, they do not climb a step. */
const STEP_SECONDS = 0.3

type Gravity = { pull: number; jumpSpeed: number; jumps: number }
const EARTH: Gravity = { pull: 10, jumpSpeed: 5, jumps: 1 }
const MOON: Gravity = { pull: 3, jumpSpeed: 6, jumps: 3 }
const GLIDE_FALL = -1

let jumps = 0
let stepping = 0

/** The touch joystick sprints when it is held at its edge, as the explorer's controller does. */
function groundSpeed(step: Step): number {
  const settings = step.info.activeAvatarLocomotionSettings
  if (inputSystem.isPressed(InputAction.IA_MODIFIER))
    return settings?.runSpeed ?? RUN_SPEED
  const walk = settings?.walkSpeed ?? WALK_SPEED
  const jog = settings?.jogSpeed ?? JOG_SPEED
  return walk + (jog - walk) * pushOf(step)
}

function updateFall(
  step: Step,
  { pull, jumpSpeed, jumps: most }: Gravity
): void {
  if (step.grounded && body.fall <= 0) {
    body.fall = 0
    jumps = 0
  }
  if (jumps < most && (step.grounded || jumps > 0) && jumpPressed(step)) {
    body.fall = jumpSpeed
    jumps += 1
  } else if (!step.grounded) body.fall -= pull * step.dt
}

const alongGround = (velocity: Vector3 | undefined): number =>
  velocity !== undefined ? Math.hypot(velocity.x, velocity.z) : 0

/** The client slides the round foot of the avatar up a step, unless the velocity points down. */
function holdToGround({ info, dt }: Step): number {
  const asked = alongGround(info.requestedVelocity)
  const stopped = asked > 0.5 && alongGround(info.actualVelocity) < asked / 2
  stepping = stopped ? STEP_SECONDS : stepping - dt
  return stepping > 0 ? 0 : STICK_TO_GROUND
}

/** Adds the jumps and falls to the velocity along the ground. */
export function withFall(step: Step, gravity: Gravity = EARTH): Vector3 {
  updateFall(step, gravity)
  const rises = body.fall + body.push.y > 0
  return Vector3.create(
    body.velocity.x,
    step.grounded && !rises ? holdToGround(step) : body.fall,
    body.velocity.z
  )
}

export const walk: Rule = (step) => {
  body.velocity = alongStick(step, groundSpeed(step))
  return { velocity: withFall(step) }
}

export const slideOnIce: Rule = (step) => {
  body.velocity = approach(
    body.velocity,
    alongStick(step, groundSpeed(step)),
    (pushOf(step) > 0 ? ICE_ACCELERATION : ICE_BRAKING) * step.dt
  )
  const slides = pushOf(step) === 0 && Vector3.length(body.velocity) > 1
  return {
    velocity: withFall(step),
    // Missing, the client picks its own from the speed.
    animation: slides ? clip('Slide') : undefined
  }
}

function airClip(glides: boolean): ClipName {
  if (glides) return 'Gliding_AvatarForwardRig'
  if (body.fall < 0) return 'Jump_Fall_Loop'
  return jumps > 1 ? 'DoubleJump_Base' : 'Jump_Mid'
}

export const moonwalk: Rule = (step) => {
  body.velocity = alongStick(step, groundSpeed(step))
  const velocity = withFall(step, MOON)
  if (step.grounded && velocity.y < 0) return { velocity }
  const glides =
    body.fall <= GLIDE_FALL && inputSystem.isPressed(InputAction.IA_JUMP)
  if (glides) body.fall = GLIDE_FALL
  return {
    velocity: Vector3.create(velocity.x, body.fall, velocity.z),
    animation: clip(airClip(glides))
  }
}
