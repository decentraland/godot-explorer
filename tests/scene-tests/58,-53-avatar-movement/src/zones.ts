import { Color4, Vector3 } from '@dcl/sdk/math'

export type ZoneName =
  | 'stick'
  | 'ice'
  | 'fly'
  | 'course'
  | 'bike'
  | 'climb'
  | 'clips'
  | 'face'
  | 'rail'
  | 'moon'
  | 'dash'
export type Zone = {
  name: ZoneName
  min: Vector3
  max: Vector3
  color: Color4
  sign: string
  /** What QA has to see in it. */
  check: string
}

const HEIGHT = 40

function zone(
  name: ZoneName,
  [west, east]: [number, number],
  [south, north]: [number, number],
  color: Color4,
  sign: string,
  check: string
): Zone {
  return {
    name,
    min: Vector3.create(west, -1, south),
    max: Vector3.create(east, HEIGHT, north),
    color,
    sign,
    check
  }
}

/** Where the scene drives the player. Outside of them the explorer's own controller does. */
export const ZONES: Zone[] = [
  zone(
    'stick',
    [1, 15],
    [9, 31],
    Color4.create(0.1, 0.25, 0.7, 1),
    'STICK\nthe push sets the speed',
    'The avatar goes where you point, faster the more you push, and runs if you hold it at the edge. The wall stops you, the ramp lifts you, the grey platform carries you. The pads throw you as far as the ones outside.'
  ),
  zone(
    'ice',
    [17, 31],
    [9, 19],
    Color4.create(0.75, 0.92, 1, 1),
    'ICE\nyou keep sliding',
    'You speed up slowly and keep sliding after you let the joystick go, with the pose of a slide.'
  ),
  zone(
    'fly',
    [17, 31],
    [21, 31],
    Color4.create(0.45, 0.2, 0.65, 1),
    'FLY\nlook up and push forward',
    'You fly where the camera looks and hover when you let go. Leave the zone in the air: you fall, and Jump opens the glider.'
  ),
  zone(
    'course',
    [33, 47],
    [9, 31],
    Color4.create(0.6, 0.35, 0.1, 1),
    'OBSTACLES\nthings that move you',
    'The disc turns you and your view, you walk up the stairs, the lift takes you up, the red block pushes you aside. You do not go through the corner, and you fall as soon as your head hits the roof. "slow" and "no jump" work here as they do outside.'
  ),
  zone(
    'bike',
    [49, 63],
    [9, 31],
    Color4.create(0.1, 0.45, 0.2, 1),
    'BIKE\nleft and right steer',
    'You sit on a bike that the scene brings, and pedal faster the faster you go. Forward speeds up, back brakes. You lean into the turns, forward to speed up and back to brake.'
  ),
  zone(
    'climb',
    [1, 15],
    [33, 47],
    Color4.create(0.5, 0.12, 0.12, 1),
    'CLIMB\npush into the wall',
    'Your hands and feet climb the wall, faster the more you push, and stop when you do. The wall carries you sideways while you hold on. You can stand on top. Jump lets go.'
  ),
  zone(
    'clips',
    [17, 31],
    [33, 47],
    Color4.create(0.55, 0.5, 0.1, 1),
    'ANIMATIONS\nthe scene picks them',
    'Step on a pad and walk around: you keep its animation. "glide" brings its glider. "slow" and "back" walk that way, "fade" takes 2 seconds to change. "once" flips and stays at the end, "rewind" never ends the flip. "sound" has steps. "emote" makes you dance until you move.'
  ),
  zone(
    'face',
    [1, 15],
    [49, 63],
    Color4.create(0.1, 0.45, 0.5, 1),
    'FACE\nyou look at the pillar',
    'The avatar faces the pillar all the time, also when it goes sideways or back.'
  ),
  zone(
    'rail',
    [17, 31],
    [49, 63],
    Color4.create(0.6, 0.2, 0.45, 1),
    'RAIL\nstep on the white pad',
    'The scene takes you around the track and leaves you where you got on. The joystick does nothing during the ride, the camera does. Jump gets you off.'
  ),
  zone(
    'moon',
    [33, 47],
    [33, 63],
    Color4.create(0.3, 0.3, 0.38, 1),
    'MOON\nthree jumps, hold to glide',
    'Jumps are high and slow, and you have three. Hold Jump while you fall to glide, with the glider of the scene. You can reach the last tower.'
  ),
  zone(
    'dash',
    [49, 63],
    [33, 63],
    Color4.create(0.65, 0.3, 0.05, 1),
    'DASH\nstep on the white pad',
    'The scene asks for 80 m/s and the client gives 50. The thin wall at the end stops you.'
  )
]

export function zoneAt(position: Vector3): Zone | null {
  const inside = ({ min, max }: Zone): boolean =>
    position.x >= min.x &&
    position.x <= max.x &&
    position.y >= min.y &&
    position.y <= max.y &&
    position.z >= min.z &&
    position.z <= max.z
  return ZONES.find(inside) ?? null
}
