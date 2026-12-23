import { alongStick, body, clip, pushOf, type Rule } from '../motion'
import { withFall } from './ground'

/** The same for every clip, so that it shows that the scene picks the clip and not the speed. */
const SPEED = 3

/** The ones that this client shows apart at one speed: its gaits follow the speed as well. */
export const CLIPS = {
  idle: 'Idle',
  walk: 'Walk',
  glide: 'Gliding_AvatarForwardRig'
}
let chosen = CLIPS.walk

export function chooseClip(name: string): void {
  chosen = name
}

export const playClip: Rule = (step) => {
  body.velocity = alongStick(step, pushOf(step) * SPEED)
  return {
    velocity: withFall(step),
    // At rest an emote may play over the clip.
    animation: clip(chosen, pushOf(step) === 0)
  }
}
