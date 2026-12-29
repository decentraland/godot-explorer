import {
  AvatarLocomotionSettings,
  InputModifier,
  Physics,
  Transform,
  engine
} from '@dcl/sdk/ecs'
import { Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { movePlayerTo, triggerEmote } from '~system/RestrictedActions'
import { box, goAndCome, pad, sign } from './build'
import { CLIP_PADS, EMOTE_PAD, chooseClip } from './rules/clips'
import { startDash } from './rules/dash'
import { PILLAR } from './rules/face'
import { STATION, trackAt } from './rules/rail'
import { ZONES } from './zones'

const FREEZE_SECONDS = 3
const GREY = Color4.Gray()
const ORANGE = Color4.create(1, 0.5, 0, 1)

/** The wall in the stick zone: its south face, and where it ends to the east. */
export const WALL = { x: 11, z: 24, width: 5, depth: 0.4 }
/** The platform goes from one end to the other and back in the stick zone. */
export const PLATFORM = { z: 17, from: 3.5, to: 9.5, period: 8 }
export const DISC = { x: 36.5, z: 16.5, size: 4.5, degreesPerSecond: 40 }
export const LIFT = { x: 44, z: 16.5, from: 0.1, to: 5, period: 8 }
export const PUSHER = { x: 36, from: 21, to: 25, period: 6 }
/** The inside of the corner, open to the south-west. */
export const CORNER = { x: 46, z: 24 }
export const ROOF = { x: 41, z: 28.5, under: 2.4 }
export const STAIRS = { x: 40, z: 20, steps: 3, rise: 0.2, run: 0.8 }
export const SLOW = { walkSpeed: 1, jogSpeed: 3, runSpeed: 4 }
export const SLOW_PAD = { x: 36, z: 12 }
export const NO_JUMP_PAD = { x: 40, z: 12 }
export const TELEPORT_PAD = { x: 44, z: 12 }
export const TELEPORT_TO = Vector3.create(35, 0, 29.5)
/** The wall to climb, which goes `reach` to each side of `x`. */
export const CLIFF = {
  x: 8,
  reach: 2.5,
  south: 42,
  depth: 3,
  width: 7,
  height: 6,
  period: 12
}
export const cliff = engine.addEntity()
export const TOWERS = [
  { x: 37, z: 40, height: 4 },
  { x: 43, z: 45, height: 9 },
  { x: 37, z: 51, height: 14 },
  { x: 43, z: 57, height: 20 }
]
export const DASH_PAD = { x: 56, z: 37 }
export const DASH_WALL = { z: 61, depth: 0.1 }

/** The same three pushes, for the explorer's controller and for the one of the stick zone. */
function pushPads(z: number): void {
  pad(4, z, Color4.Yellow(), 'impulse up', () => {
    Physics.applyImpulseToPlayer(Vector3.create(0, 10, 0))
  })
  pad(8, z, ORANGE, 'impulse >', () => {
    Physics.applyImpulseToPlayer(Vector3.create(10, 0, 0))
  })
  const wind = engine.addEntity()
  pad(
    12,
    z,
    Color4.Green(),
    '< wind',
    () => {
      Physics.applyForceToPlayer(wind, Vector3.create(-15, 0, 0))
    },
    () => {
      Physics.removeForceFromPlayer(wind)
    }
  )
}

/** What a scene asks of any controller: the explorer's obeys, and so does the one of this scene. */
function settingPads(z: number): void {
  pad(
    SLOW_PAD.x,
    z,
    Color4.Teal(),
    'slow',
    () => {
      AvatarLocomotionSettings.createOrReplace(engine.PlayerEntity, SLOW)
    },
    () => {
      AvatarLocomotionSettings.deleteFrom(engine.PlayerEntity)
    }
  )
  pad(
    NO_JUMP_PAD.x,
    z,
    Color4.Magenta(),
    'no jump',
    () => {
      InputModifier.createOrReplace(engine.PlayerEntity, {
        mode: InputModifier.Mode.Standard({ disableJump: true })
      })
    },
    () => {
      InputModifier.deleteFrom(engine.PlayerEntity)
    }
  )
}

function freeze(): void {
  const until = Date.now() + FREEZE_SECONDS * 1000
  while (Date.now() < until);
}

function buildFloor(): void {
  box(
    Vector3.create(32, 0, 32),
    Vector3.create(64, 0.02, 64),
    Color4.create(0.12, 0.12, 0.14, 1),
    false
  )
  for (const { min, max, color, sign: text } of ZONES) {
    const x = (min.x + max.x) / 2
    const z = (min.z + max.z) / 2
    box(
      Vector3.create(x, 0.01, z),
      Vector3.create(max.x - min.x, 0.03, max.z - min.z),
      color,
      false
    )
    sign(Vector3.create(x, 3, min.z), text)
  }
}

function buildStickZone(): void {
  pushPads(12)
  pad(13, 16, Color4.Red(), `hang ${FREEZE_SECONDS} s`, freeze)
  const { x, z, width, depth } = WALL
  box(
    Vector3.create(x, 1.5, z + depth / 2),
    Vector3.create(width, 3, depth),
    GREY,
    true
  )
  // 20 degrees, up to the north
  box(
    Vector3.create(4, 0.9, 24.5),
    Vector3.create(3, 0.2, 6),
    GREY,
    true,
    Quaternion.fromEulerDegrees(-20, 0, 0)
  )
  const from = Vector3.create(PLATFORM.from, 0.05, PLATFORM.z)
  const to = Vector3.create(PLATFORM.to, 0.05, PLATFORM.z)
  const platform = box(from, Vector3.create(3, 0.1, 3), GREY, true)
  goAndCome(platform, from, to, PLATFORM.period)
}

function buildCourse(): void {
  settingPads(SLOW_PAD.z)
  pad(TELEPORT_PAD.x, TELEPORT_PAD.z, Color4.White(), 'teleport', () => {
    void movePlayerTo({ newRelativePosition: TELEPORT_TO })
  })

  const disc = box(
    Vector3.create(DISC.x, 0.05, DISC.z),
    Vector3.create(DISC.size, 0.1, DISC.size),
    GREY,
    true
  )
  let turned = 0
  engine.addSystem((dt: number) => {
    turned = (turned + DISC.degreesPerSecond * dt) % 360
    Transform.getMutable(disc).rotation = Quaternion.fromEulerDegrees(
      0,
      turned,
      0
    )
  })

  // Most of it is under the floor, so that nobody ends up below it.
  const height = LIFT.to + 1
  const low = Vector3.create(LIFT.x, LIFT.from - height / 2, LIFT.z)
  const high = Vector3.create(LIFT.x, LIFT.to - height / 2, LIFT.z)
  const lift = box(low, Vector3.create(3, height, 3), GREY, true)
  goAndCome(lift, low, high, LIFT.period)

  const south = Vector3.create(PUSHER.x, 1, PUSHER.from)
  const north = Vector3.create(PUSHER.x, 1, PUSHER.to)
  const pusher = box(south, Vector3.create(4, 2, 1), Color4.Red(), true)
  goAndCome(pusher, south, north, PUSHER.period)

  box(
    Vector3.create(CORNER.x - 2, 1.5, CORNER.z + 0.2),
    Vector3.create(4, 3, 0.4),
    GREY,
    true
  )
  box(
    Vector3.create(CORNER.x + 0.2, 1.5, CORNER.z - 2),
    Vector3.create(0.4, 3, 4),
    GREY,
    true
  )
  box(
    Vector3.create(ROOF.x, ROOF.under + 0.1, ROOF.z),
    Vector3.create(5, 0.2, 4),
    GREY,
    true
  )
}

function buildStairs(): void {
  const { x, z, steps, rise, run } = STAIRS
  const end = z + steps * run + 1
  for (let step = 0; step < steps; step++) {
    const from = z + step * run
    const height = (step + 1) * rise
    box(
      Vector3.create(x, height / 2, (from + end) / 2),
      Vector3.create(2, height, end - from),
      GREY,
      true
    )
  }
}

/** Keeps the bike in the scene, whose edge is a metre away. */
function buildFence(): void {
  box(Vector3.create(63.5, 0.75, 20), Vector3.create(0.4, 1.5, 22), GREY, true)
}

function buildCliff(): void {
  const { x, reach, south, depth, width, height, period } = CLIFF
  const west = Vector3.create(x - reach, height / 2, south + depth / 2)
  const east = Vector3.create(x + reach, height / 2, south + depth / 2)
  const size = Vector3.create(width, height, depth)
  box(west, size, GREY, true, Quaternion.Identity(), cliff)
  goAndCome(cliff, west, east, period)
}

function buildClipPads(): void {
  for (const [label, choice] of Object.entries(CLIP_PADS))
    pad(choice.x, choice.z, Color4.White(), label, () => {
      chooseClip(choice)
    })
  pad(EMOTE_PAD.x, EMOTE_PAD.z, ORANGE, 'emote', () => {
    void triggerEmote({ predefinedEmote: 'dance' })
  })
}

function buildTrack(): void {
  const pieces = 32
  for (let piece = 0; piece < pieces; piece++) {
    const at = trackAt(piece / pieces)
    box(
      Vector3.create(at.x, at.y - 0.1, at.z),
      Vector3.create(0.3, 0.1, 0.3),
      Color4.White(),
      false
    )
  }
  box(
    Vector3.create(STATION.x, 0.03, STATION.z),
    Vector3.create(1.6, 0.04, 1.6),
    Color4.White(),
    false
  )
}

function buildTowers(): void {
  for (const { x, z, height } of TOWERS)
    box(
      Vector3.create(x, height / 2, z),
      Vector3.create(4, height, 4),
      GREY,
      true
    )
}

function buildDashLane(): void {
  pad(DASH_PAD.x, DASH_PAD.z, Color4.White(), 'dash', startDash)
  box(
    Vector3.create(DASH_PAD.x, 1.5, DASH_WALL.z + DASH_WALL.depth / 2),
    Vector3.create(12, 3, DASH_WALL.depth),
    GREY,
    true
  )
}

export function createPlayground(): void {
  buildFloor()
  // Outside of the zones, for the explorer's controller.
  pushPads(5)
  settingPads(5)
  buildStickZone()
  buildCourse()
  buildStairs()
  buildFence()
  buildCliff()
  buildClipPads()
  box(
    Vector3.create(PILLAR.x, 1.5, PILLAR.z),
    Vector3.create(1, 3, 1),
    GREY,
    true
  )
  buildTrack()
  buildTowers()
  buildDashLane()
}
