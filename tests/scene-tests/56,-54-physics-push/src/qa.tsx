import ReactEcs, { Label, UiEntity } from '@dcl/sdk/react-ecs'
import {
  ColliderLayer,
  Material,
  MeshRenderer,
  Transform,
  TriggerArea,
  engine,
  triggerAreaEventsSystem
} from '@dcl/sdk/ecs'
import { Color4, Vector3 } from '@dcl/sdk/math'
import { applyImpulse, removeForce, setForce, type Push } from './push'
import {
  LEGACY_FORCE_30_CLIMB,
  LEGACY_FORCE_40_CLIMB,
  LEGACY_IMPULSE_10_PEAK,
  PHYSICS_FORCE_20_CLIMB,
  PHYSICS_IMPULSE_10_PEAK
} from './references'

type Case = { label: string; expected: string; run: () => void }

const up = (y: number): Push['legacy'] => Vector3.create(0, y, 0)

const CASES: Case[] = [
  {
    label: 'Legacy impulse 10',
    expected: `peak ${LEGACY_IMPULSE_10_PEAK.toFixed(2)} m`,
    run: () => applyImpulse({ legacy: up(10) })
  },
  {
    label: 'Physics impulse 10',
    expected: `peak ${PHYSICS_IMPULSE_10_PEAK.toFixed(2)} m`,
    run: () => applyImpulse({ physics: up(10) })
  },
  {
    label: 'Legacy force 30 N',
    expected: `rises ${LEGACY_FORCE_30_CLIMB.toFixed(1)} m/s`,
    run: () => setForce({ legacy: up(30) })
  },
  {
    label: 'Legacy force 8 N',
    expected: 'standing: nothing; gliding: sinks about 0.25 m/s',
    run: () => setForce({ legacy: up(8) })
  },
  {
    label: 'Legacy force 40 N',
    expected: `rises ${LEGACY_FORCE_40_CLIMB.toFixed(1)} m/s`,
    run: () => setForce({ legacy: up(40) })
  },
  {
    label: 'Physics force 20 N',
    expected: `climbs ${PHYSICS_FORCE_20_CLIMB.toFixed(1)} m/s`,
    run: () => setForce({ physics: up(20) })
  },
  { label: 'Stop force', expected: 'falls back', run: removeForce }
]

/** A jump pad: a legacy impulse of 10 whenever the player enters the yellow square, up to 0.8 m over it. */
export function createJumpPad(): void {
  const marker = engine.addEntity()
  Transform.create(marker, { position: Vector3.create(13, 0.03, 13), scale: Vector3.create(2, 0.05, 2) })
  MeshRenderer.setBox(marker)
  Material.setPbrMaterial(marker, { albedoColor: Color4.Yellow() })

  const pad = engine.addEntity()
  Transform.create(pad, { position: Vector3.create(13, 0.4, 13), scale: Vector3.create(2, 0.8, 2) })
  TriggerArea.setBox(pad, ColliderLayer.CL_PLAYER)
  triggerAreaEventsSystem.onTriggerEnter(pad, () => applyImpulse({ legacy: up(10) }))
}

let last = 'none'
let ground = 0
let peak = 0
let speed = 0
let previous: number | undefined

engine.addSystem((dt: number) => {
  const y = Transform.getOrNull(engine.PlayerEntity)?.position.y
  if (y === undefined) return
  if (previous !== undefined && dt > 0) speed = (y - previous) / dt
  previous = y
  peak = Math.max(peak, y - ground)
})

function start(entry: Case): void {
  last = `${entry.label} (expected: ${entry.expected})`
  ground = Transform.getOrNull(engine.PlayerEntity)?.position.y ?? 0
  peak = 0
  entry.run()
}

export function qaContent(): ReactEcs.JSX.Element {
  return (
    <UiEntity uiTransform={{ width: '100%', flexDirection: 'column', margin: { top: 12 } }}>
      {CASES.map((entry) => (
        <Label
          key={entry.label}
          value={`${entry.label} — ${entry.expected}`}
          fontSize={16}
          color={Color4.White()}
          textAlign="middle-left"
          uiTransform={{ width: '100%', height: 36, margin: { top: 4 }, padding: { left: 8 } }}
          uiBackground={{ color: Color4.create(0.2, 0.3, 0.6, 1) }}
          onMouseDown={() => start(entry)}
        />
      ))}
      <Label
        value={`Last: ${last}\nPeak: ${peak.toFixed(2)} m · vertical speed: ${speed.toFixed(2)} m/s`}
        fontSize={16}
        color={Color4.Yellow()}
        textAlign="top-left"
        textWrap="wrap"
        uiTransform={{ width: '100%', margin: { top: 8 } }}
      />
    </UiEntity>
  )
}
