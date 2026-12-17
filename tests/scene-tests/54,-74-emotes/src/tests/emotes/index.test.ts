import { AvatarEmoteCommand, AvatarMask, Transform, engine } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { movePlayerTo, triggerEmote, triggerSceneEmote } from '~system/RestrictedActions'
import { skipTest, test } from 'testing-library/src/testing'
import { assert } from 'testing-library/src/testing/assert'
import { type TestFunctionContext } from 'testing-library/src/testing/types'
import { query } from 'testing-library/src/utils/engine'
import { assertMovePlayerTo } from 'testing-library/src/utils/helpers'
import { hold } from 'testing-library/src/utils/input'

// AvatarEmoteCommand.state, as the explorer writes it (avatar_emote_command.proto).
const STARTED = 0
const INTERRUPTED = 2

const states: number[] = []
AvatarEmoteCommand.onChange(engine.PlayerEntity, (value) => {
  if (value?.state !== undefined) states.push(value.state)
})

/** Waits until the local avatar is built: an emote sent before that is parked until it is. */
async function avatarReady(context: TestFunctionContext): Promise<void> {
  for (let tick = 0; tick < 1200; tick++) {
    const reply = await query('avatar', { by: 'local', filters: { collect_nodes: { '.': ['avatar_ready'] } } })
    if (reply?.godot?.['.']?.avatar_ready === true) return
    await context.helpers.waitNTicks(1)
  }
  assert(false, 'the local avatar never got ready')
}

test('restricted actions: movePlayerTo reports an applied move inside the scene', async function (context) {
  const result = await movePlayerTo({ newRelativePosition: Vector3.create(4, 0, 4) })
  assert(result?.success === true, 'the in-scene move must return success: true')
  assert(
    await context.helpers.waitTicksUntil(() => {
      const { x, z } = Transform.get(engine.PlayerEntity).position
      return Math.abs(x - 4) < 0.1 && Math.abs(z - 4) < 0.1
    }),
    'the player did not reach the requested position'
  )
})

test('restricted actions: movePlayerTo rejects a destination outside the scene', async function (context) {
  const result = await movePlayerTo({ newRelativePosition: Vector3.create(32, 0, 4) })
  assert(result?.success === false, 'the out-of-scene move must return success: false')
  await context.helpers.waitNTicks(2)
  assert(Transform.get(engine.PlayerEntity).position.x < 16, 'the rejected move left the scene')
})

test('restricted actions: triggerSceneEmote rejects a missing asset', async function () {
  const result = await triggerSceneEmote({ src: 'assets/missing_emote.glb' })
  assert(result?.success === false, 'a missing scene emote must return success: false')
})

/** Triggers `emote`, walks forward for a second, and returns the emote states seen. */
async function emoteAndWalk(context: TestFunctionContext, emote: string, masked: boolean): Promise<number[]> {
  await assertMovePlayerTo(context, Vector3.create(8, 0, 2), Vector3.create(8, 1, 16))
  await avatarReady(context)
  states.length = 0
  await triggerEmote(masked ? { predefinedEmote: emote, mask: AvatarMask.AM_UPPER_BODY } : { predefinedEmote: emote })
  // Wall clock, not ticks: the emote is downloaded on first use, and a headless run spends
  // ticks far faster than that.
  const deadline = Date.now() + 15000
  while (!states.includes(STARTED) && Date.now() < deadline) await context.helpers.waitNTicks(1)
  await hold(context, 'ia_forward', 60)
  await context.helpers.waitNTicks(10)
  return [...states]
}

// #2621: an upper-body (masked) emote keeps playing while the player walks; a full-body one is
// cancelled by movement.
test('emotes: an upper-body emote keeps playing while the player walks', async function (context) {
  const seen = await emoteAndWalk(context, 'wave', true)
  assert(seen.includes(STARTED), `the emote never started: states ${JSON.stringify(seen)}`)
  assert(!seen.includes(INTERRUPTED), `walking interrupted the upper-body emote: states ${JSON.stringify(seen)}`)
})

// Skipped until #3244 is fixed: only a scene's first emote plays, and this is the second.
skipTest('emotes: walking interrupts a full-body emote', async function (context) {
  const seen = await emoteAndWalk(context, 'clap', false)
  assert(seen.includes(STARTED), `the emote never started: states ${JSON.stringify(seen)}`)
  assert(seen.includes(INTERRUPTED), `walking did not interrupt the full-body emote: states ${JSON.stringify(seen)}`)
})

test('restricted actions: triggerSceneEmote reports a scene clip starting', async function (context) {
  await avatarReady(context)
  // The earlier wearable emote uses the same avatar cooldown.
  const readyAt = Date.now() + 600
  await context.helpers.waitTicksUntil(() => Date.now() >= readyAt)
  states.length = 0
  const result = await triggerSceneEmote({ src: 'assets/restricted_actions_emote.glb' })
  assert(result?.success === true, 'a playable scene emote must return success: true')
  assert(await context.helpers.waitTicksUntil(() => states.includes(STARTED)), 'the scene emote never started')
})

test('restricted actions: triggerSceneEmote rejects a mapped GLB without an animation', async function (context) {
  const readyAt = Date.now() + 600
  await context.helpers.waitTicksUntil(() => Date.now() >= readyAt)
  const result = await triggerSceneEmote({ src: 'assets/no_animation_emote.glb' })
  assert(result?.success === false, 'a mapped asset that cannot be played must return success: false')
})
