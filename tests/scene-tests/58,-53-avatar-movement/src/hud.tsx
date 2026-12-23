import { engine } from '@dcl/sdk/ecs'
import { Color4, Vector3 } from '@dcl/sdk/math'
import ReactEcs, { Label, ReactEcsRenderer, UiEntity } from '@dcl/sdk/react-ecs'
import { movePlayerTo } from '~system/RestrictedActions'
import { drivingZone } from './drive'
import { movementInfo, type MovementInfo } from './movement'
import { ZONES } from './zones'

const PAD = 90
const DOT = 16

let visited = -1

/** Leaves the player right outside, looking in: the way in is a part of the check. */
function goToNextZone(): void {
  const zone = drivingZone()
  if (zone !== null) visited = ZONES.indexOf(zone)
  visited = (visited + 1) % ZONES.length
  const { min, max } = ZONES[visited]
  const x = (min.x + max.x) / 2
  void movePlayerTo({
    newRelativePosition: Vector3.create(x, 0, min.z - 1),
    cameraTarget: Vector3.create(x, 1.5, max.z)
  })
}

function speed(velocity: Vector3 | undefined): string {
  return velocity !== undefined
    ? `${Math.hypot(velocity.x, velocity.z).toFixed(1)} m/s`
    : '-'
}

function clipText({ activeAnimationState: state }: MovementInfo): string {
  if (state === undefined) return 'Clip: chosen by the client'
  const name = state.src.replace('.glb', '')
  return `Clip: ${name}, ${state.playbackTime.toFixed(1)} s`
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

function Readings(props: { info: MovementInfo }): ReactEcs.JSX.Element {
  const { info } = props
  const stick = info.moveStick
  return (
    <UiEntity uiTransform={{ width: '100%', flexDirection: 'column' }}>
      <Line
        text={
          info.controlled
            ? `Moved by: this scene (${drivingZone()?.name})`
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
      <Line text={clipText(info)} />
      <Label
        value="Next zone >"
        fontSize={18}
        color={Color4.Yellow()}
        uiTransform={{ padding: 10, margin: { top: 6 } }}
        uiBackground={{ color: Color4.create(1, 1, 1, 0.15) }}
        onMouseDown={goToNextZone}
      />
    </UiEntity>
  )
}

function Hud(): ReactEcs.JSX.Element {
  const info = movementInfo()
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
        <Readings info={info} />
      ) : (
        <Line
          text="This client does not let scenes move the player. Open the link again with &avatar-movement=true"
          color={Color4.Red()}
        />
      )}
    </UiEntity>
  )
}

/** What the player's zone has to do, clear of the QA steps and of the buttons. */
function Check(): ReactEcs.JSX.Element | null {
  const zone = drivingZone()
  if (zone === null) return null
  return (
    <UiEntity
      uiTransform={{
        positionType: 'absolute',
        position: { top: '14%', left: '68%' },
        width: '25%',
        padding: 10
      }}
      uiBackground={{ color: Color4.create(0, 0, 0, 0.75) }}
    >
      <Line text={zone.check} />
    </UiEntity>
  )
}

/** Their own renderers: they stay while the QA steps are hidden. */
export function showHud(): void {
  ReactEcsRenderer.addUiRenderer(engine.addEntity(), Hud)
  ReactEcsRenderer.addUiRenderer(engine.addEntity(), Check)
}
