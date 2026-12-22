import { engine } from '@dcl/sdk/ecs'
import { Color4, type Vector3 } from '@dcl/sdk/math'
import ReactEcs, { Label, ReactEcsRenderer, UiEntity } from '@dcl/sdk/react-ecs'
import { drivingZone } from './drive'
import { movementInfo } from './movement'

const PAD = 90
const DOT = 16

function speed(velocity: Vector3 | undefined): string {
  return velocity !== undefined
    ? `${Math.hypot(velocity.x, velocity.z).toFixed(1)} m/s`
    : '-'
}

function Line(props: { text: string; color?: Color4 }): ReactEcs.JSX.Element {
  return (
    <Label
      value={props.text}
      fontSize={16}
      color={props.color ?? Color4.White()}
      textAlign="middle-left"
      textWrap="wrap"
      uiTransform={{ width: '100%', margin: { top: 4 } }}
    />
  )
}

function StickPad(props: { x: number; y: number }): ReactEcs.JSX.Element {
  const at = (value: number): number => ((value + 1) / 2) * (PAD - DOT)
  return (
    <UiEntity
      uiTransform={{ width: PAD, height: PAD, margin: { top: 8 } }}
      uiBackground={{ color: Color4.create(1, 1, 1, 0.15) }}
    >
      <UiEntity
        uiTransform={{
          positionType: 'absolute',
          position: { left: at(props.x), top: at(-props.y) },
          width: DOT,
          height: DOT
        }}
        uiBackground={{ color: Color4.Yellow() }}
      />
    </UiEntity>
  )
}

function Hud(): ReactEcs.JSX.Element {
  const info = movementInfo()
  const zone = drivingZone()
  const stick = info?.moveStick
  return (
    <UiEntity
      uiTransform={{
        positionType: 'absolute',
        position: { top: '14%', left: '3%' },
        width: '21%',
        flexDirection: 'column',
        padding: 12
      }}
      uiBackground={{ color: Color4.create(0, 0, 0, 0.75) }}
    >
      {info !== null ? (
        <UiEntity uiTransform={{ width: '100%', flexDirection: 'column' }}>
          <Line
            text={
              info.controlled
                ? `Moved by: this scene (${zone})`
                : 'Moved by: the explorer'
            }
            color={info.controlled ? Color4.Green() : Color4.White()}
          />
          <Line
            text={
              stick !== undefined
                ? `Stick: ${Math.round(Math.hypot(stick.x, stick.y) * 100)} %`
                : 'Stick: not in use'
            }
          />
          <StickPad x={stick?.x ?? 0} y={stick?.y ?? 0} />
          <Line text={`Asked: ${speed(info.requestedVelocity)}`} />
          <Line text={`Real: ${speed(info.actualVelocity)}`} />
        </UiEntity>
      ) : (
        <Line
          text="This client does not let scenes move the player. Open the link again with &avatar-movement=true"
          color={Color4.Red()}
        />
      )}
    </UiEntity>
  )
}

/** Its own renderer: it stays while the QA steps are hidden. */
export function showHud(): void {
  ReactEcsRenderer.addUiRenderer(engine.addEntity(), Hud)
}
