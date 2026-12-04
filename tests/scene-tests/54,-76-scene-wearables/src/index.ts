// Not on testing-library: it pins @dcl/sdk 7.31.0, which drops AvatarEquippedData.wearables, so this
// scene has no automated checks and is not in scenes.json. Its panel is the QA repro.
import { startPanel } from './panel'

export function main(): void {
  startPanel()
}
