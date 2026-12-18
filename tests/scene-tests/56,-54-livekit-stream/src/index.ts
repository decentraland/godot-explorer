import { createBlackRoom } from 'testing-library/src/utils/black-room'
import { showQaSteps } from 'testing-library/src/qa/panel'
import { STREAM_STEPS, StreamControls, showStreamScreens } from './qa'
import './tests/livekit-stream/index.test'

export function main(): void {
  createBlackRoom()
  showStreamScreens()
  showQaSteps('LiveKit Stream', STREAM_STEPS, StreamControls)
}
