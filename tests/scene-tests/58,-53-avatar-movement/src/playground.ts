import {
  Billboard,
  BillboardMode,
  ColliderLayer,
  Material,
  MeshCollider,
  MeshRenderer,
  Physics,
  TextShape,
  Transform,
  TriggerArea,
  engine,
  triggerAreaEventsSystem,
  type Entity
} from '@dcl/sdk/ecs'
import { Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { ZONES, type ZoneName } from './zones'

const ZONE_COLORS: Record<ZoneName, Color4> = {
  stick: Color4.create(0.1, 0.25, 0.7, 1),
  ice: Color4.create(0.75, 0.92, 1, 1),
  fly: Color4.create(0.45, 0.2, 0.65, 1)
}
const ZONE_SIGNS: Record<ZoneName, string> = {
  stick: 'STICK\nthe push sets the speed',
  ice: 'ICE\nyou keep sliding',
  fly: 'FLY\nlook up and push forward'
}

const FREEZE_SECONDS = 3
/** The wall in the stick zone: its south face, and where it ends to the east. */
export const WALL = { x: 11, z: 24, width: 5, depth: 0.4 }
/** The platform goes from one end to the other and back in the stick zone. */
export const PLATFORM = { z: 17, from: 3.5, to: 9.5, period: 8 }

function box(
  position: Vector3,
  scale: Vector3,
  color: Color4,
  solid: boolean,
  rotation = Quaternion.Identity()
): Entity {
  const entity = engine.addEntity()
  Transform.create(entity, { position, scale, rotation })
  MeshRenderer.setBox(entity)
  Material.setPbrMaterial(entity, {
    albedoColor: color,
    metallic: 0,
    roughness: 1
  })
  if (solid) MeshCollider.setBox(entity)
  return entity
}

function sign(position: Vector3, text: string, fontSize = 3): void {
  const entity = engine.addEntity()
  Transform.create(entity, { position })
  Billboard.create(entity, { billboardMode: BillboardMode.BM_Y })
  TextShape.create(entity, {
    text,
    fontSize,
    textColor: Color4.White(),
    outlineWidth: 0.15,
    outlineColor: Color4.Black()
  })
}

function pad(
  x: number,
  z: number,
  color: Color4,
  label: string,
  enter: () => void,
  exit?: () => void
): void {
  box(Vector3.create(x, 0.03, z), Vector3.create(2, 0.04, 2), color, false)
  sign(Vector3.create(x, 0.6, z + 1.2), label, 1.5)
  const area = engine.addEntity()
  Transform.create(area, {
    position: Vector3.create(x, 0.4, z),
    scale: Vector3.create(2, 0.8, 2)
  })
  TriggerArea.setBox(area, ColliderLayer.CL_PLAYER)
  triggerAreaEventsSystem.onTriggerEnter(area, enter)
  if (exit !== undefined) triggerAreaEventsSystem.onTriggerExit(area, exit)
}

/** The same three pushes, for the explorer's controller and for the one of the stick zone. */
function pushPads(z: number): void {
  pad(4, z, Color4.Yellow(), 'impulse up', () => {
    Physics.applyImpulseToPlayer(Vector3.create(0, 10, 0))
  })
  pad(8, z, Color4.create(1, 0.5, 0, 1), 'impulse >', () => {
    Physics.applyImpulseToPlayer(Vector3.create(10, 0, 0))
  })
  const wind = engine.addEntity()
  pad(
    12,
    z,
    Color4.Green(),
    '< wind',
    () => {
      Physics.applyForceToPlayer(wind, Vector3.create(-15, 0, 0))
    },
    () => {
      Physics.removeForceFromPlayer(wind)
    }
  )
}

function freeze(): void {
  const until = Date.now() + FREEZE_SECONDS * 1000
  while (Date.now() < until);
}

function movePlatform(platform: Entity): void {
  let time = 0
  engine.addSystem((dt: number) => {
    time += dt
    const way = (1 - Math.cos((time / PLATFORM.period) * 2 * Math.PI)) / 2
    Transform.getMutable(platform).position.x =
      PLATFORM.from + (PLATFORM.to - PLATFORM.from) * way
  })
}

export function createPlayground(): void {
  box(
    Vector3.create(16, 0, 16),
    Vector3.create(32, 0.02, 32),
    Color4.create(0.12, 0.12, 0.14, 1),
    false
  )
  for (const { name, min, max } of ZONES) {
    const center = Vector3.create(
      (min.x + max.x) / 2,
      0.01,
      (min.z + max.z) / 2
    )
    box(
      center,
      Vector3.create(max.x - min.x, 0.03, max.z - min.z),
      ZONE_COLORS[name],
      false
    )
    sign(Vector3.create(center.x, 3, min.z), ZONE_SIGNS[name])
  }

  pushPads(5)
  pushPads(12)
  pad(13, 16, Color4.Red(), `hang ${FREEZE_SECONDS} s`, freeze)

  const grey = Color4.Gray()
  const { x, z, width, depth } = WALL
  box(
    Vector3.create(x, 1.5, z + depth / 2),
    Vector3.create(width, 3, depth),
    grey,
    true
  )
  // 20 degrees, up to the north
  box(
    Vector3.create(4, 0.9, 24.5),
    Vector3.create(3, 0.2, 6),
    grey,
    true,
    Quaternion.fromEulerDegrees(-20, 0, 0)
  )
  movePlatform(
    box(
      Vector3.create(PLATFORM.from, 0.05, PLATFORM.z),
      Vector3.create(3, 0.1, 3),
      grey,
      true
    )
  )
}
