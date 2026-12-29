import { isQaMode, showQaSteps } from 'testing-library/src/qa/panel'
import { startDriving } from './drive'
import { showHud } from './hud'
import { preloadClips } from './motion'
import { createPlayground } from './playground'
import './tests/avatar-movement/index.test'

export function main(): void {
  preloadClips()
  createPlayground()
  startDriving()
  if (isQaMode) showHud()
  showQaSteps('Avatar Movement', [
    'The panel on the left says who moves you: "the explorer" here. A red message there means the client was opened without &avatar-movement=true.',
    'Hide these steps and press "Next zone" on the right: it leaves you at the edge of a colored zone. Walk in: the panel turns to "this scene", and the text under the button says what has to happen. There are 11 zones.',
    'Walk out of any zone: the explorer moves you again, and nothing jumps or stops.',
    'In the blue zone (stick), step on the red pad: the scene hangs for 3 seconds, and the panel on the left with it. You can still walk and turn; then the scene takes you back.'
  ])
}
