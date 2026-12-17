import { EasingFunction, Entity, MeshRenderer, Transform, Tween, TweenLoop, TweenSequence, TweenState, TweenStateStatus, engine } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { test } from 'testing-library/src/testing'
import { assert } from 'testing-library/src/testing/assert'

const STEP_MS = 500
/** Only a safety net: every wait below ends on what the engine reports, long before this. */
const TIMEOUT_MS = 20_000
const A = Vector3.create(4, 1, 4)
const B = Vector3.create(6, 1, 4)
const C = Vector3.create(6, 1, 6)
const D = Vector3.create(4, 1, 6)

const near = (a: Vector3, b: Vector3) => Vector3.distance(a, b) < 0.05
const move = (start: Vector3, end: Vector3) => ({
  mode: Tween.Mode.Move({ start, end }),
  duration: STEP_MS,
  easingFunction: EasingFunction.EF_LINEAR
})

/** Samples the entity's position every tick for `ms` of wall clock, or until `done` says so. */
async function sample(
  context: any,
  entity: Entity,
  ms: number,
  done: (positions: Vector3[]) => boolean = () => false
): Promise<Vector3[]> {
  const deadline = Date.now() + ms
  const positions: Vector3[] = []
  while (Date.now() < deadline && !done(positions)) {
    await context.helpers.waitNTicks(1)
    positions.push(Vector3.clone(Transform.get(entity).position))
  }
  return positions
}

/**
 * The directions the entity moved in, one letter per run of samples (+x 'E', -x 'W', +z 'N', -z 'S'):
 * a corner can fall between two ticks, a direction cannot. Jumps (a restart) are left out.
 */
function moves(positions: Vector3[]): string {
  let out = ''
  for (let i = 1; i < positions.length; i++) {
    const dx = positions[i].x - positions[i - 1].x
    const dz = positions[i].z - positions[i - 1].z
    if (Math.max(Math.abs(dx), Math.abs(dz)) < 0.001 || Math.abs(dx) + Math.abs(dz) > 3) continue
    const move = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'E' : 'W') : dz > 0 ? 'N' : 'S'
    if (!out.endsWith(move)) out += move
  }
  return out
}

function cube(): Entity {
  const entity = engine.addEntity()
  Transform.create(entity, { position: A })
  MeshRenderer.setBox(entity)
  return entity
}

test('tween sequence: the steps play in order once and then it completes', async function (context) {
  const entity = cube()
  Tween.create(entity, move(A, B))
  TweenSequence.create(entity, { sequence: [move(B, C), move(C, D)] })
  try {
    const positions = await sample(
      context,
      entity,
      TIMEOUT_MS,
      () => TweenState.getOrNull(entity)?.state === TweenStateStatus.TS_COMPLETED
    )
    assert(moves(positions) === 'ENW', `moved ${moves(positions)}, expected E then N then W`)
    assert(near(Transform.get(entity).position, D), `ended at ${JSON.stringify(Transform.get(entity).position)}`)
    assert(TweenState.getOrNull(entity)?.state === TweenStateStatus.TS_COMPLETED, 'the sequence never completed')
  } finally {
    engine.removeEntity(entity)
  }
})

test('tween sequence: TL_RESTART plays the whole sequence again from its first step', async function (context) {
  const entity = cube()
  Tween.create(entity, move(A, B))
  TweenSequence.create(entity, { sequence: [move(B, C)], loop: TweenLoop.TL_RESTART })
  try {
    let completed = false
    const positions = await sample(context, entity, TIMEOUT_MS, (p) => {
      completed ||= TweenState.getOrNull(entity)?.state === TweenStateStatus.TS_COMPLETED
      return moves(p).length >= 4
    })
    // Back at A in one jump, then the same way again.
    assert(moves(positions).startsWith('ENEN'), `moved ${moves(positions)}, expected E N E N`)
    // One looping sequence, not a Tween rewritten at every step: it never reports a step completed.
    assert(!completed, 'TweenState reported TS_COMPLETED while the sequence loops')
  } finally {
    engine.removeEntity(entity)
  }
})

test('tween sequence: TL_YOYO plays the whole sequence forward, then backward to its start', async function (context) {
  const entity = cube()
  Tween.create(entity, move(A, B))
  TweenSequence.create(entity, { sequence: [move(B, C)], loop: TweenLoop.TL_YOYO })
  try {
    const positions = await sample(context, entity, TIMEOUT_MS, (p) => moves(p).length >= 5)
    assert(moves(positions).startsWith('ENSWE'), `moved ${moves(positions)}, expected E N S W E`)
  } finally {
    engine.removeEntity(entity)
  }
})

test('tween sequence: a MoveRotateScale step goes forward and back with TL_YOYO', async function (context) {
  const entity = cube()
  Tween.create(entity, {
    mode: Tween.Mode.MoveRotateScale({
      position: { start: A, end: B },
      scale: { start: Vector3.One(), end: Vector3.create(2, 2, 2) }
    }),
    duration: STEP_MS,
    easingFunction: EasingFunction.EF_LINEAR
  })
  TweenSequence.create(entity, { sequence: [], loop: TweenLoop.TL_YOYO })
  try {
    // The scale goes from 1 to 2 as the position goes from A to B, on all three axes. It is compared
    // at every tick because the peak lasts less than a tick on a slow runner.
    let drift = 0
    let peak = 0
    const positions = await sample(context, entity, TIMEOUT_MS, (p) => {
      if (p.length === 0) return false
      const { x, y, z } = Transform.get(entity).scale
      const expected = 1 + (p[p.length - 1].x - A.x) / (B.x - A.x)
      drift = Math.max(drift, Math.abs(x - expected), Math.abs(y - expected), Math.abs(z - expected))
      peak = Math.max(peak, x)
      return moves(p).length >= 3
    })
    assert(moves(positions).startsWith('EWE'), `moved ${moves(positions)}, expected E W E`)
    assert(drift < 0.02, `the scale drifted ${drift} from the position`)
    assert(peak > 1.9, `the scale only reached ${peak}`)
  } finally {
    engine.removeEntity(entity)
  }
})

test('tween sequence: playing false pauses it where it is, and true resumes from there', async function (context) {
  const entity = cube()
  Tween.create(entity, move(A, B))
  TweenSequence.create(entity, { sequence: [move(B, C)] })
  try {
    await sample(context, entity, TIMEOUT_MS, () => Transform.get(entity).position.x > 5)
    Tween.getMutable(entity).playing = false
    await context.helpers.waitNTicks(2)
    const pausedAt = Vector3.clone(Transform.get(entity).position)
    const whilePaused = await sample(context, entity, STEP_MS)
    assert(
      whilePaused.every((p) => near(p, pausedAt)),
      `moved while paused: ${moves([pausedAt, ...whilePaused])}`
    )
    assert(TweenState.getOrNull(entity)?.state === TweenStateStatus.TS_PAUSED, 'TweenState is not paused')
    Tween.getMutable(entity).playing = true
    const positions = await sample(
      context,
      entity,
      TIMEOUT_MS,
      () => TweenState.getOrNull(entity)?.state === TweenStateStatus.TS_COMPLETED
    )
    assert(moves([pausedAt, ...positions]) === 'EN', `moved ${moves([pausedAt, ...positions])} after resuming, expected E then N`)
    assert(near(Transform.get(entity).position, C), `ended at ${JSON.stringify(Transform.get(entity).position)}`)
  } finally {
    engine.removeEntity(entity)
  }
})

// The scene's main.composite (so main.crdt) holds entity 600: a Tween from (2,1,2) to (4,1,2) and a
// TweenSequence on to (4,1,4), as the scene editor writes them. The engine receives them before
// the scene's code runs.
test('tween sequence: a sequence written in main.crdt plays to its last step', async function (context) {
  const entity = 600 as Entity
  const end = Vector3.create(4, 1, 4)
  await sample(context, entity, TIMEOUT_MS, () => near(Transform.get(entity).position, end))
  assert(near(Transform.get(entity).position, end), `stopped at ${JSON.stringify(Transform.get(entity).position)}`)
})
