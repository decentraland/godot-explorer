import { Transform, engine } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { test } from 'testing-library/src/testing'
import { assert } from 'testing-library/src/testing/assert'
import { type TestFunctionContext } from 'testing-library/src/testing/types'
import { query } from 'testing-library/src/utils/engine'
import { assertMovePlayerTo } from 'testing-library/src/utils/helpers'
import { tap } from 'testing-library/src/utils/input'
import { applyImpulse, removeForce, setForce } from '../../push'
import {
  LEGACY_FORCE_30_CLIMB,
  LEGACY_FORCE_40_CLIMB,
  LEGACY_IMPULSE_10_PEAK,
  PHYSICS_FORCE_20_CLIMB,
  PHYSICS_IMPULSE_10_PEAK
} from '../../references'

const START = Vector3.create(8, 0, 8)
const FACING = Vector3.create(8, 1, 16)
// The runner steps at a fixed 60 fps, but a scene tick can span more than one frame: rates are
// measured over the game time that passed, not over ticks.
const FPS = 60

let clock = 0
engine.addSystem((dt: number) => {
  clock += dt
})

function up(y: number): Vector3 {
  return Vector3.create(0, y, 0)
}

function height(): number {
  return Transform.get(engine.PlayerEntity).position.y
}

async function restart(context: TestFunctionContext, from: Vector3 = START): Promise<void> {
  removeForce()
  await assertMovePlayerTo(context, from, FACING)
  await context.helpers.waitNTicks(20)
}

/** The highest the player gets over `frames` frames, above where it was. */
async function highestRise(context: TestFunctionContext, frames: number): Promise<number> {
  const ground = height()
  let highest = 0
  for (let frame = 0; frame < frames; frame++) {
    await context.helpers.waitNTicks(1)
    highest = Math.max(highest, height() - ground)
  }
  return highest
}

/** How far the player rises over `frames` frames. */
async function rise(context: TestFunctionContext, frames: number): Promise<number> {
  const from = height()
  await context.helpers.waitNTicks(frames)
  return height() - from
}

/** The player's mean vertical speed over about `seconds`. */
async function climbRate(context: TestFunctionContext, seconds: number): Promise<number> {
  const from = height()
  const start = clock
  await context.helpers.waitNTicks(Math.round(seconds * FPS))
  return (height() - from) / (clock - start)
}

async function jumpCount(): Promise<number> {
  return (await query('state')).player_jump_count
}

function near(actual: number, expected: number, tolerance: number, what: string): void {
  assert(
    Math.abs(actual - expected) <= tolerance,
    `${what}: ${actual.toFixed(3)}, expected ${expected.toFixed(3)} ± ${tolerance}`
  )
}

test('physics-push: a legacy impulse peaks where the Unity explorer does', async function (context) {
  await restart(context)
  applyImpulse({ legacy: up(10) })
  near(await highestRise(context, 90), LEGACY_IMPULSE_10_PEAK, 0.12, 'peak (m)')
})

test('physics-push: a physics impulse peaks at the physical height', async function (context) {
  await restart(context)
  applyImpulse({ physics: up(10) })
  near(await highestRise(context, 90), PHYSICS_IMPULSE_10_PEAK, 0.12, 'peak (m)')
})

test('physics-push: a legacy force of 4g lifts a standing player at the Unity explorer speed', async function (context) {
  await restart(context)
  setForce({ legacy: up(40) })
  near(await climbRate(context, 2), LEGACY_FORCE_40_CLIMB, 0.06, 'climb (m/s)')
  removeForce()
})

test('physics-push: a legacy force between g and 4g holds a standing player with the Unity drift', async function (context) {
  await restart(context)
  setForce({ legacy: up(30) })
  near(await climbRate(context, 3), LEGACY_FORCE_30_CLIMB, 0.04, 'drift (m/s)')
  removeForce()
})

test('physics-push: a force under g leaves the player standing, legacy or physics', async function (context) {
  for (const push of [{ legacy: up(8) }, { physics: up(8) }]) {
    await restart(context)
    setForce(push)
    const risen = await highestRise(context, FPS)
    assert(risen < 0.05, `${JSON.stringify(push)} lifted the player ${risen.toFixed(3)} m`)
  }
  removeForce()
})

test('physics-push: a physics force over g settles at (F - g) × 2/3 m/s', async function (context) {
  await restart(context)
  setForce({ physics: up(20) })
  await context.helpers.waitNTicks(3 * FPS)
  near(await climbRate(context, 0.5), PHYSICS_FORCE_20_CLIMB, 0.35, 'climb (m/s)')
  removeForce()
})

test('physics-push: an upward impulse stops a fall only under the legacy rules', async function (context) {
  const moved: Record<string, number> = {}
  for (const style of ['legacy', 'physics'] as const) {
    await restart(context, Vector3.create(8, 10, 8))
    // falling at about 3 m/s
    applyImpulse({ [style]: up(3) })
    moved[style] = await rise(context, 10)
  }
  assert(moved.legacy > 0, `after a legacy impulse the player moved ${moved.legacy.toFixed(3)} m, expected up`)
  assert(moved.physics < 0, `after a physics impulse the player moved ${moved.physics.toFixed(3)} m, expected down`)
})

test('physics-push: an upward legacy impulse near the ground gives the jumps back', async function (context) {
  for (const style of ['legacy', 'physics'] as const) {
    await restart(context)
    const ground = height()
    // A jump peaks about 1 m up. It rises at up to 9 m/s, so an impulse sent on the way up lands
    // frames later past the 1 m reach; on the way down, falling at g, it moves under 0.05 m a
    // frame. Push as it falls back through 0.6 m, with no query in between. The physics case still
    // counting 1 shows the jump counted.
    await tap(context, 'ia_jump')
    let highest = 0
    for (let tick = 0; tick < 2 * FPS; tick++) {
      highest = Math.max(highest, height() - ground)
      if (highest > 0.7 && height() - ground < 0.6) break
      await context.helpers.waitNTicks(1)
    }
    const pushedAt = (height() - ground).toFixed(2)
    assert(highest > 0.7 && height() - ground < 0.6, `the jump peaked at ${highest.toFixed(2)} m, now ${pushedAt} m`)
    applyImpulse({ [style]: up(2) })
    // The impulse can take a few ticks to reach the player; a physics one leaves it falling, and it
    // lands about 15 frames later.
    await context.helpers.waitNTicks(6)
    const expected = style === 'legacy' ? 0 : 1
    const count = await jumpCount()
    assert(count === expected, `after a ${style} impulse pushed at ${pushedAt} m up the jump count is ${count}, expected ${expected}`)
  }
})

// The QA panel's jump pad (qa.tsx): stepping on it fires a legacy impulse of 10.
test('physics-push: the QA jump pad launches a player who steps on it', async function (context) {
  await restart(context)
  const ground = height()
  await assertMovePlayerTo(context, Vector3.create(13, 0, 13), FACING)
  let highest = 0
  for (let tick = 0; tick < 90; tick++) {
    await context.helpers.waitNTicks(1)
    const above = height() - ground
    highest = Math.max(highest, above)
    // Only the first flight: falling back into the pad launches again, from higher up.
    if (above < highest - 0.2) break
  }
  near(highest, LEGACY_IMPULSE_10_PEAK, 0.3, 'pad launch peak (m)')
  await restart(context)
})
