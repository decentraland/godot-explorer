import {
  Material,
  MeshCollider,
  MeshRenderer,
  Transform,
  engine,
  type Entity
} from '@dcl/sdk/ecs'
import { type Color4, type Vector3 } from '@dcl/sdk/math'

export function box(
  position: Vector3,
  scale: Vector3,
  color: Color4,
  solid: boolean
): Entity {
  const entity = engine.addEntity()
  Transform.create(entity, { position, scale })
  MeshRenderer.setBox(entity)
  Material.setPbrMaterial(entity, {
    albedoColor: color,
    metallic: 0,
    roughness: 1
  })
  if (solid) MeshCollider.setBox(entity)
  return entity
}
