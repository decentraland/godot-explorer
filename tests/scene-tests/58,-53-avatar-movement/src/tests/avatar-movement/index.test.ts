import { Transform, engine } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { test } from 'testing-library/src/testing'
import { assert } from 'testing-library/src/testing/assert'
import { type TestFunctionContext } from 'testing-library/src/testing/types'
import { assertMovePlayerTo } from 'testing-library/src/utils/helpers'
import {
  hold,
  joystick,
  press,
  release,
  tap
} from 'testing-library/src/utils/input'
import { yawOf } from '../../motion'
import { movementInfo, type MovementInfo } from '../../movement'
import {
  CLIFF,
  CORNER,
  DASH_PAD,
  DASH_WALL,
  DISC,
  LIFT,
  NO_JUMP_PAD,
  PLATFORM,
  PUSHER,
  ROOF,
  SLOW,
  SLOW_PAD,
  STAIRS,
  TELEPORT_PAD,
  TELEPORT_TO,
  TOWERS,
  WALL
} from '../../playground'
import { LEAN_IN_TURN } from '../../rules/bike'
import { CLIP_PADS, REWIND_SECONDS } from '../../rules/clips'
import { PILLAR } from '../../rules/face'
import { JOG_SPEED, RUN_SPEED, WALK_SPEED } from '../../rules/ground'
import { LAP_SECONDS, STATION, TRACK_HEIGHT } from '../../rules/rail'
import { ZONES } from '../../zones'

const OUTSIDE = Vector3.create(16, 0, 2)
const STICK_ZONE = Vector3.create(1.8, 0, 10)
const ICE_ZONE = Vector3.create(24, 0, 10)
const FLY_ZONE = Vector3.create(24, 0, 22)
const FORWARD = { x: 0, y: -1 }
/** The joystick's direction `degrees` to the right of forward. */
const toTheRight = (degrees: number): { x: number; y: number } => ({
  x: Math.sin((degrees * Math.PI) / 180),
  y: -Math.cos((degrees * Math.PI) / 180)
})
/** Pushes under this do nothing; the stick goes from 0 to 1 over the rest. */
const DEAD_ZONE = 0.5
/** Time for a clip to download and to be read. */
const CLIP_LOAD_TICKS = 600

function position(): Vector3 {
  return Transform.get(engine.PlayerEntity).position
}

function near(
  actual: number,
  expected: number,
  tolerance: number,
  what: string
): void {
  assert(
    Math.abs(actual - expected) <= tolerance,
    `${what}: ${actual.toFixed(2)}, expected ${expected.toFixed(
      2
    )} ± ${tolerance}`
  )
}

/** Stands at `from`, looking north or at `target`, until the scene or the explorer has taken over. */
async function start(
  context: TestFunctionContext,
  from: Vector3,
  target?: Vector3
): Promise<void> {
  await assertMovePlayerTo(
    context,
    from,
    target ?? Vector3.create(from.x, 1.5, from.z + 20)
  )
  await context.helpers.waitNTicks(20)
}

/** Reads `read` in every update while `run` goes on. */
async function watch<T>(read: () => T, run: () => Promise<void>): Promise<T[]> {
  const seen: T[] = []
  const watcher = (): void => {
    seen.push(read())
  }
  engine.addSystem(watcher)
  try {
    await run()
  } finally {
    engine.removeSystem(watcher)
  }
  return seen
}

const horizontal = (velocity: Vector3 | undefined): number =>
  velocity !== undefined ? Math.hypot(velocity.x, velocity.z) : 0
const top = (values: number[]): number => Math.max(0, ...values)
const range = (values: number[]): number =>
  Math.max(...values) - Math.min(...values)
const DEGREES = 180 / Math.PI
/** Within half a turn of zero. */
const wrap = (degrees: number): number => ((degrees + 540) % 360) - 180
/** Where a direction of the avatar points in the scene. */
const avatarAxis = (axis: Vector3): Vector3 =>
  Vector3.rotate(axis, Transform.get(engine.PlayerEntity).rotation)
const facing = (): number => yawOf(avatarAxis(Vector3.Forward())) * DEGREES
const cameraYaw = (): number =>
  yawOf(
    Vector3.rotate(
      Vector3.Forward(),
      Transform.get(engine.CameraEntity).rotation
    )
  ) * DEGREES
/** Ticks at the 60 per second of the test runner. */
const seconds = (time: number): number => Math.ceil(time * 60)

test('avatar-movement: the explorer moves the player until the scene writes the component', async function (context) {
  await start(context, OUTSIDE)
  assert(
    movementInfo() !== null,
    'the client does not write AvatarMovementInfo: run it with --avatar-movement'
  )
  assert(
    movementInfo()?.controlled === false,
    'outside the zones the scene should not move the player'
  )
  await start(context, STICK_ZONE)
  assert(
    movementInfo()?.controlled === true,
    'in the stick zone the scene should move the player'
  )
})

test("avatar-movement: the joystick's push sets the speed", async function (context) {
  for (const strength of [0.3, 0.6, 0.8, 1]) {
    await start(context, STICK_ZONE)
    const seen = await watch(
      () => ({
        stick: movementInfo()?.moveStick,
        speed: horizontal(movementInfo()?.actualVelocity)
      }),
      // Shorter than the half second after which a full push runs.
      // Not straight: a push that starts at full strength on one axis is what a key does, and is
      // reported as one.
      async () => {
        await joystick(context, toTheRight(5), strength, 25)
      }
    )
    const push = top(
      seen.map(({ stick }) =>
        stick !== undefined ? Math.hypot(stick.x, stick.y) : 0
      )
    )
    const expected = Math.max(0, (strength - DEAD_ZONE) / (1 - DEAD_ZONE))
    near(push, expected, 0.05, `length of the stick pushed ${strength}`)
    const wanted = push > 0 ? WALK_SPEED + (JOG_SPEED - WALK_SPEED) * push : 0
    near(
      top(seen.map(({ speed }) => speed)),
      wanted,
      0.3,
      `speed with the stick pushed ${strength} (m/s)`
    )
  }
})

test('avatar-movement: holding the joystick at its edge runs with the scene too', async function (context) {
  await start(context, STICK_ZONE)
  const speeds = await watch(
    () => horizontal(movementInfo()?.actualVelocity),
    async () => {
      await joystick(context, toTheRight(5), 1, 90)
    }
  )
  near(top(speeds), RUN_SPEED, 0.3, 'speed (m/s)')
})

test('avatar-movement: the stick points anywhere, not in eight directions', async function (context) {
  await start(context, Vector3.create(4, 0, 14))
  const seen = await watch(
    () => movementInfo()?.moveStick,
    async () => {
      await joystick(context, toTheRight(25), 1, 20)
    }
  )
  const stick = seen.find((value) => value !== undefined) ?? { x: 0, y: 0 }
  near(
    (Math.atan2(stick.x, stick.y) * 180) / Math.PI,
    25,
    2,
    'angle of the stick (degrees)'
  )
})

test('avatar-movement: a wall stops the player that a scene moves', async function (context) {
  await start(context, Vector3.create(WALL.x, 0, WALL.z - 3))
  await hold(context, 'ia_forward', 60)
  const gap = WALL.z - position().z
  assert(
    gap > 0.2 && gap < 0.6,
    `the player stopped ${gap.toFixed(2)} m from the wall`
  )
})

test('avatar-movement: a platform carries the player that a scene moves', async function (context) {
  // The platform reaches this end once per period.
  const middle = (PLATFORM.from + PLATFORM.to) / 2
  await start(context, Vector3.create(middle, 1, PLATFORM.z))
  const seen = await watch(position, async () => {
    await context.helpers.waitNTicks(PLATFORM.period * 60)
  })
  const carried = range(seen.map(({ x }) => x))
  assert(
    carried > 1,
    `the platform carried the player ${carried.toFixed(
      2
    )} m, expected more than 1`
  )
})

test('avatar-movement: the player keeps sliding on ice after the stick is let go', async function (context) {
  await start(context, ICE_ZONE)
  await joystick(context, FORWARD, 1, 45)
  const released = position().z
  await context.helpers.waitNTicks(30)
  const slid = position().z - released
  assert(
    slid > 0.8,
    `the player slid ${slid.toFixed(2)} m, expected more than 0.8`
  )
})

test('avatar-movement: the scene flies the player where the camera looks, and it hovers', async function (context) {
  await start(context, FLY_ZONE, Vector3.create(24, 12, 30))
  await joystick(context, FORWARD, 1, 50)
  await context.helpers.waitNTicks(50)
  const height = position().y
  assert(
    height > 1.5,
    `the player flew to ${height.toFixed(2)} m, expected more than 1.5`
  )
  await context.helpers.waitNTicks(60)
  near(position().y, height, 0.1, 'height one second later (m)')
})

test('avatar-movement: the same impulse lifts the player alike with either controller', async function (context) {
  const peaks: number[] = []
  // The yellow pads, outside and inside the stick zone.
  for (const z of [5, 12]) {
    await assertMovePlayerTo(
      context,
      Vector3.create(4, 0, z),
      Vector3.create(4, 1.5, z + 20)
    )
    let highest = 0
    for (let tick = 0; tick < 90; tick++) {
      await context.helpers.waitNTicks(1)
      highest = Math.max(highest, position().y)
      // Only the first flight: falling back on the pad launches again.
      if (position().y < highest - 0.2) break
    }
    peaks.push(highest)
  }
  near(peaks[0], 2.25, 0.3, "peak with the explorer's controller (m)")
  near(peaks[1], peaks[0], 0.35, "peak with the scene's (m)")
})

test('avatar-movement: every jump counts after an impulse', async function (context) {
  await start(context, Vector3.create(4, 0, 12))
  await context.helpers.waitNTicks(60)
  // Off the pad, which would launch again.
  await start(context, Vector3.create(1.8, 0, 10))
  await context.helpers.waitNTicks(30)
  for (let count = 0; count < 4; count++) {
    const heights = await watch(
      () => position().y,
      async () => {
        await tap(context, 'ia_jump')
        await context.helpers.waitNTicks(61 + count)
      }
    )
    near(top(heights), 1.25, 0.15, `peak of jump ${count + 1} (m)`)
  }
})

test('avatar-movement: out of the zones the explorer moves the player again', async function (context) {
  await start(context, STICK_ZONE)
  await start(context, OUTSIDE)
  assert(
    movementInfo()?.controlled === false,
    'the scene still moves the player'
  )
  const from = position()
  await hold(context, 'ia_forward', 30)
  await context.helpers.waitNTicks(20)
  const moved = position().z - from.z
  assert(
    moved > 0.5,
    `the player moved ${moved.toFixed(2)} m, expected more than 0.5`
  )
})

test('avatar-movement: every zone is driven by the scene, and the gaps between them by the explorer', async function (context) {
  for (const { name, min, max } of ZONES) {
    const x = (min.x + max.x) / 2
    await start(context, Vector3.create(x, 0, min.z + 0.5))
    assert(movementInfo()?.controlled === true, `nobody drives in "${name}"`)
    await start(context, Vector3.create(x, 0, min.z - 1))
    assert(
      movementInfo()?.controlled === false,
      `the scene drives out of "${name}"`
    )
  }
})

test('avatar-movement: a disc that spins turns the player and the camera', async function (context) {
  await start(context, Vector3.create(DISC.x + 1.5, 0.2, DISC.z))
  const from = { at: position(), facing: facing(), camera: cameraYaw() }
  await context.helpers.waitNTicks(60)
  const turned = wrap(facing() - from.facing)
  near(turned, DISC.degreesPerSecond, 4, 'the avatar turned (degrees)')
  near(wrap(cameraYaw() - from.camera), turned, 2, 'the camera turned')
  // The chord of that turn, 1.5 m from the middle.
  near(
    Vector3.distance(position(), from.at),
    3 * Math.sin(DISC.degreesPerSecond / DEGREES / 2),
    0.15,
    'the disc carried the player (m)'
  )
})

test('avatar-movement: a lift takes the player up and down', async function (context) {
  await start(context, Vector3.create(LIFT.x, LIFT.to + 0.5, LIFT.z))
  const heights = await watch(
    () => position().y,
    async () => {
      await context.helpers.waitNTicks(seconds(LIFT.period))
    }
  )
  const settled = heights.slice(seconds(LIFT.period / 2))
  assert(
    range(settled) > 1,
    `the lift moved the player ${range(settled).toFixed(2)} m`
  )
  near(Math.min(...heights), LIFT.from, 0.1, 'lowest point (m)')
})

test('avatar-movement: the player walks up the stairs', async function (context) {
  await start(context, Vector3.create(STAIRS.x, 0, STAIRS.z - 1.5))
  const seen = await watch(position, async () => {
    await joystick(context, FORWARD, 0.75, 90)
  })
  near(
    top(seen.map(({ y }) => y)),
    STAIRS.steps * STAIRS.rise,
    0.05,
    'highest point (m)'
  )
  assert(position().z > STAIRS.z + STAIRS.steps * STAIRS.run, 'over the stairs')
})

test('avatar-movement: the player walks onto the lift when it is down', async function (context) {
  await start(context, Vector3.create(LIFT.x - 2.4, 0, LIFT.z))
  const heights = await watch(
    () => position().y,
    async () => {
      await joystick(context, toTheRight(90), 0.6, seconds(LIFT.period) + 30)
    }
  )
  assert(
    top(heights) > 0.3,
    `the lift took the player up ${top(heights).toFixed(2)} m`
  )
})

test('avatar-movement: a block that moves pushes the player out of its way', async function (context) {
  const middle = (PUSHER.from + PUSHER.to) / 2
  await start(context, Vector3.create(PUSHER.x, 0, middle))
  await context.helpers.waitNTicks(seconds(PUSHER.period))
  const gap = Math.abs(position().z - middle)
  assert(gap > 1, `the block moved the player ${gap.toFixed(2)} m`)
  near(position().y, 0, 0.05, 'height, on the floor (m)')
})

test('avatar-movement: the player does not go through a corner', async function (context) {
  await start(
    context,
    Vector3.create(CORNER.x - 3, 0, CORNER.z - 3),
    Vector3.create(CORNER.x + 10, 1.5, CORNER.z + 10)
  )
  await hold(context, 'ia_forward', 90)
  const { x, z } = position()
  assert(
    x < CORNER.x - 0.2 && z < CORNER.z - 0.2,
    `the player ended at ${x.toFixed(2)}, ${z.toFixed(2)}`
  )
  assert(
    x > CORNER.x - 0.7 && z > CORNER.z - 0.7,
    `the player stopped before the corner: ${x.toFixed(2)}, ${z.toFixed(2)}`
  )
})

test('avatar-movement: a roof cuts the jump', async function (context) {
  const peakAt = async (x: number, z: number): Promise<number> => {
    await start(context, Vector3.create(x, 0, z))
    const heights = await watch(
      () => position().y,
      async () => {
        await tap(context, 'ia_jump')
        await context.helpers.waitNTicks(75)
      }
    )
    near(position().y, 0, 0.05, 'height after the jump (m)')
    return top(heights)
  }
  const free = await peakAt(35, 27.5)
  const under = await peakAt(ROOF.x, ROOF.z)
  near(free, 1.25, 0.15, 'peak in the open (m)')
  assert(
    under > 0.2 && under < free - 0.3,
    `peak under the roof: ${under.toFixed(2)} m`
  )
})

test("avatar-movement: the scene reads the speeds of the locomotion settings, as the explorer's controller obeys them", async function (context) {
  for (const z of [5, SLOW_PAD.z]) {
    await start(context, Vector3.create(SLOW_PAD.x, 0, z - 0.8))
    near(
      movementInfo()?.activeAvatarLocomotionSettings?.jogSpeed ?? 0,
      SLOW.jogSpeed,
      0.01,
      'jog speed in the info (m/s)'
    )
    const speeds = await watch(
      () => horizontal(movementInfo()?.actualVelocity),
      async () => {
        await joystick(context, toTheRight(5), 1, 25)
      }
    )
    near(top(speeds), SLOW.jogSpeed, 0.3, `speed at z ${z} (m/s)`)
  }
})

test("avatar-movement: the scene obeys an input modifier, as the explorer's controller does", async function (context) {
  for (const z of [5, NO_JUMP_PAD.z]) {
    const jumpAt = async (x: number): Promise<number> => {
      await start(context, Vector3.create(x, 0, z))
      const heights = await watch(
        () => position().y,
        async () => {
          await tap(context, 'ia_jump')
          await context.helpers.waitNTicks(60)
        }
      )
      return top(heights)
    }
    const onPad = await jumpAt(NO_JUMP_PAD.x)
    assert(onPad < 0.05, `jumped ${onPad.toFixed(2)} m on the pad at z ${z}`)
    const beside = await jumpAt(NO_JUMP_PAD.x - 2)
    assert(beside > 0.8, `jumped ${beside.toFixed(2)} m beside it at z ${z}`)
  }
})

test('avatar-movement: a teleport in a zone leaves the player where it says', async function (context) {
  await start(context, Vector3.create(TELEPORT_PAD.x, 0, TELEPORT_PAD.z))
  near(
    Vector3.distance(position(), TELEPORT_TO),
    0,
    0.1,
    'distance to where the pad sends (m)'
  )
  assert(
    movementInfo()?.controlled === true,
    'the scene lost the player in the teleport'
  )
})

test('avatar-movement: the avatar leans where the scene says', async function (context) {
  await start(context, Vector3.create(56, 0, 11))
  // How much the top of the avatar goes to its right, in degrees.
  const lean = (): number => {
    const up = avatarAxis(Vector3.Up())
    const yaw = yawOf(avatarAxis(Vector3.Forward()))
    const right = up.x * Math.cos(yaw) - up.z * Math.sin(yaw)
    return Math.asin(right) * DEGREES
  }
  near(lean(), 0, 1, 'lean at rest (degrees)')
  await joystick(context, FORWARD, 1, 80)
  const before = facing()
  const leans = await watch(lean, async () => {
    await joystick(context, toTheRight(89), 1, 45)
  })
  near(top(leans), LEAN_IN_TURN, 6, 'lean to the right in the turn (degrees)')
  assert(wrap(facing() - before) > 30, 'the bike did not turn to the right')
})

test('avatar-movement: the player climbs a wall, which carries it, and stands on top', async function (context) {
  await start(context, Vector3.create(CLIFF.x, 0, CLIFF.south - 1.5))
  await press('ia_forward')
  await context.helpers.waitNTicks(75)
  await release('ia_forward')
  await context.helpers.waitNTicks(5)
  const { y } = position()
  assert(y > 1 && y < CLIFF.height, `climbed to ${y.toFixed(2)} m`)
  const seen = await watch(position, async () => {
    await context.helpers.waitNTicks(seconds(CLIFF.period / 2))
  })
  near(position().y, y, 0.05, 'height while it holds on (m)')
  const aside = range(seen.map(({ x }) => x))
  assert(aside > 1, `the wall carried the player ${aside.toFixed(2)} m`)

  await press('ia_forward')
  for (let tick = 0; tick < 150 && position().y < CLIFF.height; tick++)
    await context.helpers.waitNTicks(1)
  await context.helpers.waitNTicks(5)
  await release('ia_forward')
  await context.helpers.waitNTicks(30)
  near(position().y, CLIFF.height, 0.05, 'height on top (m)')
})

test('avatar-movement: Jump lets go of the wall', async function (context) {
  await start(context, Vector3.create(CLIFF.x, 0, CLIFF.south - 1.5))
  await hold(context, 'ia_forward', 90)
  await tap(context, 'ia_jump')
  await context.helpers.waitNTicks(120)
  near(position().y, 0, 0.05, 'height after letting go (m)')
  assert(position().z < CLIFF.south - 0.6, 'the player is still at the wall')
})

type ClipState = NonNullable<MovementInfo['activeAnimationState']>

/** What the client says of the clip of a pad for `ticks` updates, once its file has loaded. */
async function playPad(
  context: TestFunctionContext,
  pad: { x: number; z: number; name: string },
  ticks: number
): Promise<ClipState[]> {
  await start(context, Vector3.create(pad.x, 0, pad.z))
  const state = (): ClipState | undefined =>
    movementInfo()?.activeAnimationState
  const src = `assets/clips/${pad.name}.glb`
  for (let tick = 0; tick < CLIP_LOAD_TICKS && state()?.src !== src; tick++)
    await context.helpers.waitNTicks(1)
  const seen = await watch(state, async () => {
    await context.helpers.waitNTicks(ticks)
  })
  const clips = seen.filter((clip): clip is ClipState => clip !== undefined)
  assert(clips.length === seen.length, `${pad.name} stops playing`)
  assert(
    clips.every((clip) => clip.src === src),
    `another clip than ${pad.name} plays`
  )
  return clips
}

test('avatar-movement: a clip of the scene loops, and the info tells where it is', async function (context) {
  const seen = await playPad(context, CLIP_PADS.walk, 90)
  const last = seen[seen.length - 1]
  near(last.duration, 1, 0.05, 'length of the clip (s)')
  assert(last.loopCount > 0, 'the clip did not loop')
  assert(
    top(seen.map(({ playbackTime }) => playbackTime)) <= last.duration,
    'the clip went on after its end'
  )
})

test('avatar-movement: a clip plays at the speed that the scene asks for, also backwards', async function (context) {
  const played = (seen: ClipState[]): number =>
    seen.slice(1).reduce((sum, { playbackTime, duration }, index) => {
      const step = playbackTime - seen[index].playbackTime
      return sum + step - Math.round(step / duration) * duration
    }, 0)
  const slow = played(await playPad(context, CLIP_PADS.slow, 60))
  near(slow, 0.25, 0.03, 'a second at a quarter of the speed (s)')
  const back = played(await playPad(context, CLIP_PADS.back, 60))
  near(back, -1, 0.05, 'a second backwards (s)')
})

test('avatar-movement: a clip that does not loop stays at its end', async function (context) {
  const seen = await playPad(context, CLIP_PADS.once, 90)
  const { playbackTime, duration, loopCount } = seen[seen.length - 1]
  near(playbackTime, duration, 0.001, 'where it stays (s)')
  assert(loopCount === 1, `it ended ${loopCount} times`)
})

test('avatar-movement: the scene sends a clip back to its start', async function (context) {
  // The first half second may still show the clip of another pad.
  const seen = (await playPad(context, CLIP_PADS.rewind, 120)).slice(30)
  const times = seen.map(({ playbackTime }) => playbackTime)
  near(top(times), REWIND_SECONDS, 0.05, 'how far it gets (s)')
  assert(
    seen.every(({ loopCount }) => loopCount === 0),
    'it ended'
  )
})

test('avatar-movement: the bike pedals as fast as it goes', async function (context) {
  await start(context, Vector3.create(56, 0, 11))
  const speeds = await watch(
    () => movementInfo()?.activeAnimationState?.speed ?? 0,
    async () => {
      await hold(context, 'ia_forward', 60)
    }
  )
  assert(speeds[0] < 0.1, 'it pedals before it goes')
  assert(top(speeds) > 1, `it pedals at ${top(speeds).toFixed(2)}`)
})

test('avatar-movement: the avatar faces what the scene says while it goes elsewhere', async function (context) {
  await start(context, Vector3.create(PILLAR.x - 3, 0, PILLAR.z - 5))
  const from = position()
  const errors = await watch(
    () => {
      const to = yawOf(Vector3.subtract(PILLAR, position())) * DEGREES
      return Math.abs(wrap(facing() - to))
    },
    async () => {
      await hold(context, 'ia_right', 60)
    }
  )
  assert(position().x - from.x > 3, 'the player did not go sideways')
  // One update behind.
  near(top(errors), 0, 3, 'off the pillar (degrees)')
})

test('avatar-movement: the scene takes the player around a track, whatever the stick does', async function (context) {
  await start(context, Vector3.create(STATION.x, 0, STATION.z))
  await press('ia_backward')
  const seen = await watch(position, async () => {
    await context.helpers.waitNTicks(seconds(LAP_SECONDS * 0.8))
  })
  await release('ia_backward')
  await context.helpers.waitNTicks(seconds(LAP_SECONDS * 0.3))
  near(
    top(seen.map(({ y }) => y)),
    TRACK_HEIGHT,
    0.1,
    'highest point of the ride (m)'
  )
  near(
    Vector3.distance(position(), STATION),
    0,
    0.5,
    'distance to the station after the lap (m)'
  )
})

test('avatar-movement: three jumps reach the first tower, and Jump glides', async function (context) {
  const [tower] = TOWERS
  await start(context, Vector3.create(tower.x + 3.5, 0, tower.z))
  const heights = await watch(
    () => position().y,
    async () => {
      for (let count = 0; count < 4; count++) {
        await tap(context, 'ia_jump')
        await context.helpers.waitNTicks(30)
      }
      await press('ia_jump')
      await context.helpers.waitNTicks(150)
    }
  )
  assert(
    top(heights) > tower.height + 1,
    `three jumps reached ${top(heights).toFixed(2)} m`
  )
  near(movementInfo()?.actualVelocity?.y ?? 0, -1, 0.1, 'fall (m/s)')
  await release('ia_jump')
})

test('avatar-movement: the client caps the speed, and a thin wall stops it', async function (context) {
  await start(context, Vector3.create(DASH_PAD.x, 0, DASH_PAD.z - 2))
  await hold(context, 'ia_forward', 10)
  const speeds = await watch(
    () => horizontal(movementInfo()?.actualVelocity),
    async () => {
      await context.helpers.waitNTicks(70)
    }
  )
  near(top(speeds), 50, 0.5, 'top speed (m/s)')
  const gap = DASH_WALL.z - position().z
  assert(
    gap > 0.2 && gap < 0.6,
    `the player stopped ${gap.toFixed(2)} m from the wall`
  )
})
