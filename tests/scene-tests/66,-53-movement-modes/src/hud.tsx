import { engine } from '@dcl/sdk/ecs'
import { Color4, Vector3 } from '@dcl/sdk/math'
import ReactEcs, { Label, ReactEcsRenderer, UiEntity } from '@dcl/sdk/react-ecs'
import { movePlayerTo } from '~system/RestrictedActions'
import { currentMode } from './drive'
import { toggleJetpack, wearsJetpack } from './jetpack'
import { LADDER } from './ladder'
import { movementInfo } from './movement'
import { POOL } from './pool'

const BLACK = Color4.create(0, 0, 0, 0.75)

function Button(props: {
  text: string
  onPress: () => void
}): ReactEcs.JSX.Element {
  return (
    <Label
      value={props.text}
      fontSize={18}
      color={Color4.Yellow()}
      uiTransform={{ width: '100%', padding: 10, margin: { bottom: 8 } }}
      uiBackground={{ color: Color4.create(1, 1, 1, 0.15) }}
      onMouseDown={props.onPress}
    />
  )
}

function readings(): string {
  const info = movementInfo()
  if (info === null)
    return 'This client does not let scenes move the player. Open the link again with &avatar-movement=true'
  const stick = info.moveStick
  const push =
    stick !== undefined
      ? `${Math.round(Math.hypot(stick.x, stick.y) * 100)} %`
      : 'not in use'
  const clip = info.activeAnimationState
  const speed = Vector3.length(info.actualVelocity ?? Vector3.Zero())
  return [
    `Moved by: ${currentMode() ?? 'the explorer'}`,
    `Stick: ${push}`,
    `Speed: ${speed.toFixed(1)} m/s`,
    clip !== undefined
      ? `Clip: ${clip.playbackTime.toFixed(1)} of ${clip.duration.toFixed(
          1
        )} s, speed ${clip.speed.toFixed(1)}`
      : 'Clip: chosen by the client'
  ].join('\n')
}

function Hud(): ReactEcs.JSX.Element {
  const middle = Vector3.create(POOL.x, 2, POOL.z)
  return (
    <UiEntity
      uiTransform={{
        positionType: 'absolute',
        position: { top: '14%', left: '70%' },
        width: '23%',
        flexDirection: 'column',
        padding: 10
      }}
      uiBackground={{ color: BLACK }}
    >
      <Button
        text={wearsJetpack() ? 'Jetpack off' : 'Jetpack on'}
        onPress={toggleJetpack}
      />
      <Button
        text="Into the water"
        onPress={() => {
          void movePlayerTo({
            newRelativePosition: Vector3.create(POOL.x - 6, 7, POOL.z),
            cameraTarget: middle
          })
        }}
      />
      <Button
        text="To the ladder"
        onPress={() => {
          void movePlayerTo({
            newRelativePosition: Vector3.create(LADDER.x - 3, 0, LADDER.z),
            cameraTarget: middle
          })
        }}
      />
      <Label
        value={readings()}
        fontSize={16}
        textAlign="top-left"
        textWrap="wrap"
        uiTransform={{ width: '100%' }}
      />
    </UiEntity>
  )
}

export function showHud(): void {
  ReactEcsRenderer.addUiRenderer(engine.addEntity(), Hud)
}
