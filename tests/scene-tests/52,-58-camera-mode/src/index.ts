import { createBlackRoom } from 'testing-library/src/utils/black-room'
import { showQaSteps } from 'testing-library/src/qa/panel'

import './tests/camera-mode/index.test'
import './tests/camera-mode/virtual-camera-fov.test'
import { ZOOM_STEPS, ZoomRepro } from './qa-zoom'

export function main(): void {
  createBlackRoom()
  showQaSteps('Scene camera zoom (VirtualCamera.fov)', ZOOM_STEPS, ZoomRepro)
}
