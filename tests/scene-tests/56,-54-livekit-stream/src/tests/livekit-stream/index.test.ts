import { type Entity, MeshRenderer, Transform, VideoPlayer, VideoState, engine } from '@dcl/sdk/ecs'
import { Vector3 } from '@dcl/sdk/math'
import { getActiveVideoStreams } from '~system/CommsApi'
import { test } from 'testing-library/src/testing'
import { assert } from 'testing-library/src/testing/assert'
import { type TestFunctionContext } from 'testing-library/src/testing/types'
import { CURRENT_STREAM, stateName, videoState } from '../../stream'

// Scene tests hold comms for the whole run, so no room is connected: these check the screens and
// the API without a stream. The stream itself is checked in QA mode (docs/livestream-testing.md).

async function untilState(
  context: TestFunctionContext,
  entity: Entity,
  expected: VideoState,
  seconds: number
): Promise<void> {
  const deadline = Date.now() + seconds * 1000
  while (Date.now() < deadline) {
    if (videoState(entity) === expected) return
    await context.helpers.waitNTicks(1)
  }
  throw new Error(`expected ${stateName(expected)}, the screen reports ${stateName(videoState(entity))}`)
}

function streamScreen(src: string): Entity {
  const screen = engine.addEntity()
  Transform.create(screen, { position: Vector3.create(8, 2, 12), scale: Vector3.create(4, 2.25, 1) })
  MeshRenderer.setPlane(screen)
  VideoPlayer.create(screen, { src, playing: true })
  return screen
}

test('livekit stream: getActiveVideoStreams answers an empty list without a room', async function () {
  const { streams } = await getActiveVideoStreams({})
  assert(Array.isArray(streams) && streams.length === 0, `it answered ${JSON.stringify(streams)}`)
})

test('livekit stream: screens wait in LOADING without a stream and report PAUSED when stopped', async function (context) {
  const current = streamScreen(CURRENT_STREAM)
  const named = streamScreen('livekit-video://stream:place:1/TR_missing')
  await untilState(context, current, VideoState.VS_LOADING, 10)
  await untilState(context, named, VideoState.VS_LOADING, 10)
  VideoPlayer.getMutable(current).playing = false
  await untilState(context, current, VideoState.VS_PAUSED, 5)
  engine.removeEntity(current)
  engine.removeEntity(named)
})
