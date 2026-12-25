import { type MovementAnimation } from '@dcl/ecs/dist/components/generated/pb/decentraland/sdk/components/avatar_movement.gen'
import {
  alongStick,
  body,
  clip,
  pushOf,
  type ClipName,
  type Rule,
  type Step
} from '../motion'
import { withFall } from './ground'

/** The same for every pad, so that it shows that the scene picks the clip and not the speed. */
const SPEED = 3
export const REWIND_SECONDS = 0.3
/** When the feet of the walk touch the ground. */
const FOOTFALLS = [0.05, 0.55]

type Change = Partial<MovementAnimation>
type Pad = {
  x: number
  z: number
  name: ClipName
  change?: Change
  /** What it asks for in one update. */
  now?: (step: Step) => Change
}

let sinceRewind = 0
let lastTime = 0
let steps = 0

/** Starts the clip over before it ends. */
function rewind({ dt }: Step): Change {
  sinceRewind += dt
  if (sinceRewind < REWIND_SECONDS) return {}
  sinceRewind = 0
  return { playbackTime: 0 }
}

/** Asks for a sound each time the clip, where the client says it is, puts a foot down. */
function stepSounds({ info }: Step): Change {
  const time = info.activeAnimationState?.playbackTime ?? 0
  const lands = FOOTFALLS.some((at) => lastTime < at && time >= at)
  lastTime = time
  if (!lands) return {}
  steps += 1
  return {
    sounds: [`assets/sounds/avatar_footstep_walk0${(steps % 2) + 1}.wav`]
  }
}

export const CLIP_PADS = {
  idle: { x: 20, z: 36, name: 'Idle' },
  walk: { x: 24, z: 36, name: 'Walk' },
  glide: { x: 28, z: 36, name: 'Gliding_AvatarForwardRig' },
  slow: { x: 20, z: 39, name: 'Walk', change: { speed: 0.25 } },
  back: { x: 24, z: 39, name: 'Walk', change: { speed: -1 } },
  fade: { x: 28, z: 39, name: 'Slide', change: { transitionSeconds: 2 } },
  once: { x: 20, z: 42, name: 'DoubleJump_Base', change: { loop: false } },
  rewind: { x: 24, z: 42, name: 'DoubleJump_Base', now: rewind },
  sound: { x: 28, z: 42, name: 'Walk', now: stepSounds }
} satisfies Record<string, Pad>
export const EMOTE_PAD = { x: 24, z: 45 }

let chosen: Pad = CLIP_PADS.walk

export function chooseClip(pad: Pad): void {
  chosen = pad
}

export const playClip: Rule = (step) => {
  body.velocity = alongStick(step, pushOf(step) * SPEED)
  return {
    velocity: withFall(step),
    animation: clip(chosen.name, {
      // At rest an emote may play over the clip.
      idle: pushOf(step) === 0,
      ...chosen.change,
      ...chosen.now?.(step)
    })
  }
}
