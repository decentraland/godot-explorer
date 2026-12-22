import { isQaMode, showQaSteps } from 'testing-library/src/qa/panel'
import { startDriving } from './drive'
import { showHud } from './hud'
import { createPlayground } from './playground'
import './tests/avatar-movement/index.test'

export function main(): void {
  createPlayground()
  startDriving()
  if (isQaMode) showHud()
  showQaSteps('Avatar Movement', [
    'The panel on the left says who moves you: "the explorer" here. A red message there means the client was opened without &avatar-movement=true.',
    'Walk into the blue zone: the panel turns to "this scene". Push the joystick a little, then all the way: the avatar speeds up with the push, runs if you hold it there, and goes exactly where you point. Walk out: nothing jumps or stops.',
    'In the blue zone: the wall stops you and you slide along it, you walk up and down the ramp, and the grey platform carries you.',
    'Step on the yellow, orange and green pads outside the blue zone, then on the same ones inside: each throws you about as far.',
    'White zone: you speed up slowly and keep sliding after you let the joystick go.',
    'Purple zone: look up and push forward to fly there; let go and you hover. Leave it in the air: you fall, and Jump opens the glider.',
    'Red pad: the scene hangs for 3 seconds, and the panel on the left with it. You can still walk and turn; then the scene takes you back.'
  ])
}
