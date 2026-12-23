import { AssetLoad, engine } from '@dcl/sdk/ecs'
import { Color4, Vector3 } from '@dcl/sdk/math'
import { isQaMode, showQaSteps } from 'testing-library/src/qa/panel'
import { box } from './build'
import { startDriving } from './drive'
import { showHud } from './hud'
import { buildJetpack } from './jetpack'
import { CLIMB_CLIP, buildLadder } from './ladder'
import { SWIM_CLIP, buildPool } from './pool'
import './tests/movement-modes/index.test'

// A port of github.com/robtfm/debug-movement-scene: the pool, the ladder and the jetpack are the
// same, and the joystick's push sets how fast they go. Everywhere else the explorer moves the player.
export function main(): void {
  box(
    Vector3.create(24, 0, 24),
    Vector3.create(48, 0.02, 48),
    Color4.create(0.1, 0.6, 0.5, 1),
    false
  )
  // A clip that loads when it first plays shows the client's own animation until then.
  AssetLoad.create(engine.addEntity(), { assets: [CLIMB_CLIP, SWIM_CLIP] })
  buildPool()
  buildLadder()
  buildJetpack()
  startDriving()
  if (isQaMode) showHud()
  showQaSteps('Movement Modes', [
    'Press "To the ladder" and push toward the orange rungs: you climb, slower with half a push. Pull back to go down. Jump lets go.',
    'Climb over the wall and fall in the water: you float, and the avatar swims with an animation that the scene brings. It moves faster when you do.',
    'In the water, hold Jump to come up and E to dive. Swim to the rungs on the inside to get out.',
    'Press "Jetpack on" and hold Jump to take off. The joystick turns you and tips you forward and back; E is a weaker push. Press the button again in the air: you fall.'
  ])
}
