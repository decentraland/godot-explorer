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
import { yawOf } from '../../body'
import { currentMode } from '../../drive'
import { toggleJetpack } from '../../jetpack'
import { LADDER } from '../../ladder'
import { movementInfo, type MovementInfo } from '../../movement'
import { POOL, SURFACE, SWIM_CLIP } from '../../pool'

const FORWARD = { x: 0, y: -1 }
/** Half of what is over the joystick's dead zone. */
const HALF_PUSH = 0.75
/** Time for the clip to download and to be read. */
const LOAD_TICKS = 600

const position = (): Vector3 => Transform.get(engine.PlayerEntity).position
const speedOf = (velocity: Vector3 | undefined): number =>
  velocity !== undefined ? Math.hypot(velocity.x, velocity.z) : 0

async function start(
  context: TestFunctionContext,
  from: Vector3,
  target: Vector3
): Promise<void> {
  await assertMovePlayerTo(context, from, target)
  await context.helpers.waitNTicks(20)
}

/** The updates that `run` takes. */
async function watch(run: () => Promise<void>): Promise<MovementInfo[]> {
  const seen: MovementInfo[] = []
  const watcher = (): void => {
    const info = movementInfo()
    if (info !== null) seen.push(info)
  }
  engine.addSystem(watcher)
  try {
    await run()
  } finally {
    engine.removeSystem(watcher)
  }
  return seen
}

const startInWater = async (
  context: TestFunctionContext,
  y: number
): Promise<void> => {
  await start(
    context,
    Vector3.create(POOL.x - 6, y, POOL.z),
    Vector3.create(POOL.x + 20, y, POOL.z)
  )
}

/** Close enough to grab it, and clear of the wall: a player that starts inside of one goes through. */
const startAtLadder = async (context: TestFunctionContext): Promise<void> => {
  await start(
    context,
    Vector3.create(LADDER.x - 0.6, 0, LADDER.z),
    Vector3.create(LADDER.x + 20, 1.5, LADDER.z)
  )
}

test('movement-modes: the explorer moves the player outside of the water', async function (context) {
  await start(context, Vector3.create(10, 0, 4), Vector3.create(10, 1.5, 24))
  assert(movementInfo() !== null, 'run the client with --avatar-movement')
  assert(movementInfo()?.controlled === false, 'the scene moves the player')
  assert(currentMode() === null, `the mode is ${currentMode()}`)
})

test('movement-modes: the water takes the player up to its surface, with the clip of the scene', async function (context) {
  await startInWater(context, 2)
  assert(
    movementInfo()?.controlled === true,
    'the scene should move the player'
  )
  for (
    let tick = 0;
    tick < LOAD_TICKS && movementInfo()?.activeAnimationState === undefined;
    tick++
  )
    await context.helpers.waitNTicks(1)
  const clip = movementInfo()?.activeAnimationState
  assert(clip?.src === SWIM_CLIP, `the clip is ${clip?.src}`)
  assert(Math.abs((clip?.duration ?? 0) - 2.125) < 0.01, `${clip?.duration} s`)

  await press('ia_jump')
  await context.helpers.waitNTicks(300)
  await release('ia_jump')
  await context.helpers.waitNTicks(60)
  const { y } = position()
  assert(Math.abs(y - SURFACE) < 0.5, `it floats at ${y.toFixed(2)} m`)
  assert(currentMode() === 'water', `the mode is ${currentMode()}`)
})

test('movement-modes: half a push swims slower, and so does the clip', async function (context) {
  const swim = async (
    push: number
  ): Promise<{ speed: number; clip: number }> => {
    await startInWater(context, 5)
    const seen = await watch(async () => {
      await joystick(context, FORWARD, push, 60)
    })
    return {
      speed: Math.max(...seen.map((info) => speedOf(info.actualVelocity))),
      clip: Math.max(
        ...seen.map((info) => info.activeAnimationState?.speed ?? 0)
      )
    }
  }
  const half = await swim(HALF_PUSH)
  const full = await swim(1)
  assert(full.speed > 5, `it swims at ${full.speed.toFixed(2)} m/s`)
  const share = half.speed / full.speed
  assert(share > 0.3 && share < 0.7, `half a push gives ${share.toFixed(2)}`)
  assert(half.clip < full.clip * 0.8, `clips at ${half.clip} and ${full.clip}`)
})

test('movement-modes: the push sets how fast the player climbs, and it stays when it ends', async function (context) {
  await startAtLadder(context)
  await joystick(context, FORWARD, HALF_PUSH, 60)
  const half = position().y
  assert(half > 0.8 && half < 2.2, `half a push climbs ${half.toFixed(2)} m`)
  await context.helpers.waitNTicks(60)
  assert(Math.abs(position().y - half) < 0.05, 'the player slides down')
  await hold(context, 'ia_forward', 60)
  const full = position().y - half
  assert(full > half * 1.4, `a full push climbs ${full.toFixed(2)} m`)
  await tap(context, 'ia_jump')
  await context.helpers.waitNTicks(150)
  assert(position().y < 0.1, 'Jump did not let go')
})

test('movement-modes: the ladder leads over the wall into the water', async function (context) {
  await startAtLadder(context)
  await press('ia_forward')
  for (let tick = 0; tick < 400 && position().x < LADDER.x + 1; tick++)
    await context.helpers.waitNTicks(1)
  await release('ia_forward')
  await context.helpers.waitNTicks(90)
  const { x, y } = position()
  assert(x > LADDER.x + 0.9, `it stayed at x ${x.toFixed(2)}`)
  assert(y < SURFACE + 0.5, `it is ${y.toFixed(2)} m high`)
  assert(currentMode() === 'water', `the mode is ${currentMode()}`)
})

test('movement-modes: the jetpack lifts the player, and the stick turns it', async function (context) {
  await start(context, Vector3.create(8, 0, 24), Vector3.create(8, 1.5, 44))
  toggleJetpack()
  try {
    await hold(context, 'ia_jump', 90)
    const { y } = position()
    assert(y > 2, `it rose ${y.toFixed(2)} m`)
    const facing = (): number =>
      yawOf(
        Vector3.rotate(
          Vector3.Forward(),
          Transform.get(engine.PlayerEntity).rotation
        )
      )
    const before = facing()
    await hold(context, 'ia_right', 20)
    const turned = (facing() - before + 360) % 360
    assert(turned > 5 && turned < 90, `it turned ${turned.toFixed(0)} degrees`)
  } finally {
    toggleJetpack()
  }
  await context.helpers.waitNTicks(30)
  assert(movementInfo()?.controlled === false, 'the scene kept the player')
})
