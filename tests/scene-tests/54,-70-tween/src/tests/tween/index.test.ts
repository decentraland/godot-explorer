import {
  EasingFunction,
  MeshRenderer,
  Transform,
  Tween,
  TweenLoop,
  TweenSequence,
  TweenState,
  TweenStateStatus,
  engine
} from '@dcl/sdk/ecs'
import { Quaternion, Vector3 } from '@dcl/sdk/math'
import { test } from 'testing-library/src/testing'
import { assert } from 'testing-library/src/testing/assert'
import { SEGMENT_MS, spin, tilt } from '../../spin'

/** The coin's spin about its local Z, in degrees 0..360, from the rotation the engine reports. */
function spinAngle(rotation: Quaternion): number {
  const local = Quaternion.multiply(Quaternion.create(-tilt.x, -tilt.y, -tilt.z, tilt.w), rotation)
  const sign = local.w < 0 ? -1 : 1
  const degrees = (2 * Math.atan2(sign * local.z, sign * local.w) * 180) / Math.PI
  return (degrees + 360) % 360
}

// #2320: on mobile the coin reached ~350° and then snapped backward before the next turn, because
// the last segment (270° -> 360°) was interpolated the long way around.
test('tween: a TL_RESTART sequence of 90° rotations always turns forward', async function (context) {
  const coin = engine.addEntity()
  Transform.create(coin, { position: Vector3.create(8, 1.5, 8), rotation: tilt })
  MeshRenderer.setCylinder(coin)
  spin(coin)
  try {
    // Tweens run on the wall clock, which the fixed-step test run outpaces: sample every tick until
    // the coin has turned a turn and a quarter (every seam, including 270° -> 360° -> 0°), five
    // segments, allowing three times that.
    const deadline = Date.now() + 3 * 5 * SEGMENT_MS
    let previous = spinAngle(Transform.get(coin).rotation)
    let turned = 0
    for (let tick = 0; Date.now() < deadline && turned < 450; tick++) {
      await context.helpers.waitNTicks(1)
      const angle = spinAngle(Transform.get(coin).rotation)
      // Forward is +; crossing 360° -> 0° is forward too.
      const delta = ((angle - previous + 540) % 360) - 180
      assert(delta >= 0, `the coin turned back ${(-delta).toFixed(1)}° at ${previous.toFixed(1)}° (tick ${tick})`)
      turned += delta
      previous = angle
    }
    assert(turned >= 450, `the coin turned ${turned.toFixed(0)}°, expected a turn and a quarter (450°)`)
  } finally {
    engine.removeEntity(coin)
  }
})

const STEP_MS = 300

/** A box at x=`fromX` and a tween step moving it along X. */
function box(fromX: number) {
  const entity = engine.addEntity()
  Transform.create(entity, { position: Vector3.create(fromX, 1, 4) })
  MeshRenderer.setBox(entity)
  return entity
}

function move(fromX: number, toX: number) {
  return {
    mode: Tween.Mode.Move({ start: Vector3.create(fromX, 1, 4), end: Vector3.create(toX, 1, 4) }),
    duration: STEP_MS,
    easingFunction: EasingFunction.EF_LINEAR
  }
}

// The explorer plays sequences of SDK 7.13+ scenes itself and reports the tween completed only
// after the last step, not after each one.
test('tween: a sequence without a loop plays every step and completes after the last', async function (context) {
  const entity = box(4)
  Tween.createOrReplace(entity, { ...move(4, 6), playing: true })
  TweenSequence.createOrReplace(entity, { sequence: [move(6, 8), move(8, 10)] })
  try {
    const deadline = Date.now() + 3 * 3 * STEP_MS
    let completedAt: number | undefined
    while (Date.now() < deadline && completedAt === undefined) {
      await context.helpers.waitNTicks(1)
      if (TweenState.getOrNull(entity)?.state === TweenStateStatus.TS_COMPLETED) {
        completedAt = Transform.get(entity).position.x
      }
    }
    assert(completedAt !== undefined, 'the sequence never completed')
    assert(Math.abs(completedAt! - 10) < 0.01, `completed at x=${completedAt}, expected the last step's end (10)`)
    // The SDK's own sequence system would now write the next Tween; it is off for this scene.
    await context.helpers.waitNTicks(10)
    const mode = Tween.get(entity).mode
    assert(mode?.$case === 'move' && mode.move.start?.x === 4, 'the SDK rewrote the Tween: it still runs the sequence')
  } finally {
    engine.removeEntity(entity)
  }
})

test('tween: a TL_YOYO sequence plays every step back to its start', async function (context) {
  const entity = box(4)
  Tween.createOrReplace(entity, { ...move(4, 6), playing: true })
  TweenSequence.createOrReplace(entity, { sequence: [move(6, 8)], loop: TweenLoop.TL_YOYO })
  try {
    // Forward 4 -> 6 -> 8, then back 8 -> 6 -> 4.
    const deadline = Date.now() + 3 * 4 * STEP_MS
    let reachedEnd = false
    let cameBack = false
    while (Date.now() < deadline && !cameBack) {
      await context.helpers.waitNTicks(1)
      const x = Transform.get(entity).position.x
      if (x > 7.5) reachedEnd = true
      cameBack = reachedEnd && x < 4.5
      assert(
        TweenState.getOrNull(entity)?.state !== TweenStateStatus.TS_COMPLETED,
        'a looping sequence reported completed'
      )
    }
    assert(reachedEnd, 'the box never reached the end of the last step (x=8)')
    assert(cameBack, 'the box never came back through the first step to its start (x=4)')
  } finally {
    engine.removeEntity(entity)
  }
})
