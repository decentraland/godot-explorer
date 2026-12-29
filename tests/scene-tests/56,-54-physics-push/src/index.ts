import { createBlackRoom } from 'testing-library/src/utils/black-room'
import { showQaSteps } from 'testing-library/src/qa/panel'
import { createJumpPad, qaContent } from './qa'
import './tests/physics-push/index.test'

export function main(): void {
  createBlackRoom()
  createJumpPad()
  showQaSteps(
    'Physics push',
    [
      'Stand still and tap each button below. The panel shows the expected result, the peak since the tap and the vertical speed.',
      'Legacy impulse 10, then Physics impulse 10: the physics one peaks higher, near the numbers shown.',
      'Legacy force 40 N: the avatar rises slowly (about 0.6 m/s). Stop force: it falls back. Legacy force 30 N: it rises slower still (about 0.2 m/s).',
      'Physics force 20 N: the avatar speeds up and settles climbing at about 6.7 m/s. Stop force.',
      'Jump twice, open the glider, wait a second and tap Physics impulse 10: the peak stays under half of the standing one and the avatar glides on.',
      'Legacy force 8 N, then jump twice and open the glider: it sinks about 0.25 m/s. Stop force: back to about 1 m/s.',
      'Walk onto the yellow pad: it launches you. Air-jump once, fall back onto the pad, and after the second launch tap jump: you air-jump again instead of opening the glider.'
    ],
    qaContent
  )
}
