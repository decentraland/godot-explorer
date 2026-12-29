import {
  InputAction,
  Material,
  MaterialTransparencyMode,
  MeshRenderer,
  PointerEventType,
  Transform,
  VisibilityComponent,
  engine,
  inputSystem,
  type Entity
} from '@dcl/sdk/ecs'
import { Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { approach, body, rises, sinks, type Motion, type Step } from './body'

const POWER = 15
const GRAVITY = 10
const DRAG = 0.1
const TURN = { speed: 150, acceleration: 200 }
const PITCH = { most: 45, speed: 100 }

type Tank = { tank: Entity; fire: Entity }
let tanks: Tank[] = []
let wearing = false
let turning = 0
let pitch = 0

export const wearsJetpack = (): boolean => wearing

export function toggleJetpack(): void {
  wearing = !wearing
  turning = 0
  pitch = 0
  for (const { tank, fire } of tanks) {
    VisibilityComponent.getMutable(tank).visible = wearing
    VisibilityComponent.getMutable(fire).visible = false
  }
}

function buildTank(x: number): Tank {
  const tank = engine.addEntity()
  MeshRenderer.setCylinder(tank)
  Material.setPbrMaterial(tank, {
    albedoColor: Color4.create(0.8, 0.8, 1, 1),
    metallic: 1,
    roughness: 0.1
  })
  Transform.create(tank, {
    parent: engine.PlayerEntity,
    position: Vector3.create(x, 1.3, -0.2),
    scale: Vector3.create(0.2, 0.4, 0.18)
  })
  VisibilityComponent.create(tank, { visible: false })

  const fire = engine.addEntity()
  MeshRenderer.setCylinder(fire, 0, 0.5)
  const color = Color4.create(1, 0.3, 0, 0.75)
  Material.setPbrMaterial(fire, {
    albedoColor: color,
    emissiveColor: color,
    emissiveIntensity: 5,
    transparencyMode: MaterialTransparencyMode.MTM_ALPHA_BLEND
  })
  Transform.create(fire, {
    parent: tank,
    position: Vector3.create(0, -1.5, 0),
    scale: Vector3.create(1, 2, 1)
  })
  VisibilityComponent.create(fire, { visible: false })
  return { tank, fire }
}

export function buildJetpack(): void {
  tanks = [buildTank(-0.1), buildTank(0.1)]
  engine.addSystem(() => {
    if (
      inputSystem.isTriggered(
        InputAction.IA_ACTION_4,
        PointerEventType.PET_DOWN
      )
    )
      toggleJetpack()
  })
}

export function jet({ dt, stick, grounded }: Step): Motion {
  if (!wearing) return null
  turning = approach(turning, stick.x * TURN.speed, TURN.acceleration * dt)
  body.yaw += turning * dt
  pitch = approach(pitch, stick.y * PITCH.most, PITCH.speed * dt)

  const power = rises() ? POWER : sinks() ? POWER * 0.75 : 0
  for (const { tank, fire } of tanks) {
    Transform.getMutable(tank).rotation = Quaternion.fromEulerDegrees(
      pitch,
      0,
      0
    )
    VisibilityComponent.getMutable(fire).visible = power > 0
    Transform.getMutable(fire).scale.y = 1.5 + Math.random()
  }

  const { x, y, z } = body.velocity
  const thrust = Vector3.rotate(
    Vector3.create(0, power, 0),
    Quaternion.fromEulerDegrees(pitch, body.yaw, 0)
  )
  const coasting = grounded
    ? Vector3.create(0, Math.max(y, 0), 0)
    : Vector3.scale(Vector3.create(x, y, z), Math.exp(-DRAG * dt))
  body.velocity = Vector3.add(
    coasting,
    Vector3.scale(Vector3.add(thrust, Vector3.create(0, -GRAVITY, 0)), dt)
  )
  return { velocity: body.velocity, yaw: body.yaw }
}
