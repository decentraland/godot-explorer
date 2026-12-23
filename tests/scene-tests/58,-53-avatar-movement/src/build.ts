import {
  Billboard,
  BillboardMode,
  ColliderLayer,
  Material,
  MeshCollider,
  MeshRenderer,
  TextShape,
  Transform,
  TriggerArea,
  engine,
  triggerAreaEventsSystem,
  type Entity
} from '@dcl/sdk/ecs'
import { Color4, Quaternion, Vector3 } from '@dcl/sdk/math'

export function box(
  position: Vector3,
  scale: Vector3,
  color: Color4,
  solid: boolean,
  rotation = Quaternion.Identity(),
  entity = engine.addEntity()
): Entity {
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

export function sign(position: Vector3, text: string, fontSize = 3): void {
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

export function pad(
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

/** Moves the entity from one point to the other and back, once per `period` seconds. */
export function goAndCome(
  entity: Entity,
  from: Vector3,
  to: Vector3,
  period: number
): void {
  let time = 0
  engine.addSystem((dt: number) => {
    time += dt
    const way = (1 - Math.cos((time / period) * 2 * Math.PI)) / 2
    Transform.getMutable(entity).position = Vector3.lerp(from, to, way)
  })
}
