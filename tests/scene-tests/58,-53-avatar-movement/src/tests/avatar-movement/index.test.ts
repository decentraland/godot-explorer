import { Transform, engine } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { test } from 'testing-library/src/testing'
import { assert } from 'testing-library/src/testing/assert'
import { type TestFunctionContext } from 'testing-library/src/testing/types'
import { assertMovePlayerTo } from 'testing-library/src/utils/helpers'
import { hold, joystick } from 'testing-library/src/utils/input'
import { JOG_SPEED, RUN_SPEED, WALK_SPEED } from '../../drive'
import { movementInfo } from '../../movement'
import { PLATFORM, WALL } from '../../playground'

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
  const carried =
    top(seen.map(({ x }) => x)) - Math.min(...seen.map(({ x }) => x))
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
