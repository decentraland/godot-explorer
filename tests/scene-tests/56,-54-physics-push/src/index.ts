import { createBlackRoom } from 'testing-library/src/utils/black-room'
import { showQaSteps } from 'testing-library/src/qa/panel'
import { qaContent } from './qa'
import './tests/physics-push/index.test'

export function main(): void {
  createBlackRoom()
  showQaSteps(
    'Physics push',
    [
      'Stand still and tap each button below. The panel shows the expected result, the peak since the tap and the vertical speed.',
      'Legacy impulse 10, then Physics impulse 10: the physics one peaks higher, near the numbers shown.',
      'Legacy force 40 N: the avatar rises slowly (about 0.6 m/s). Stop force: it falls back.',
      'Physics force 20 N: the avatar speeds up and settles climbing at about 6.7 m/s. Stop force.',
      'Jump twice, open the glider, wait a second and tap Physics impulse 10: the peak stays under half of the standing one and the avatar glides on.'
    ],
    qaContent
  )
}
