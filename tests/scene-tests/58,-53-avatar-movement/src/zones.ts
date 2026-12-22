import { Vector3 } from '@dcl/sdk/math'

export type ZoneName = 'stick' | 'ice' | 'fly'
export type Zone = { name: ZoneName; min: Vector3; max: Vector3 }

/** Where the scene drives the player. Outside of them the explorer's own controller does. */
export const ZONES: Zone[] = [
  {
    name: 'stick',
    min: Vector3.create(1, -1, 9),
    max: Vector3.create(15, 12, 31)
  },
  {
    name: 'ice',
    min: Vector3.create(17, -1, 9),
    max: Vector3.create(31, 12, 19)
  },
  {
    name: 'fly',
    min: Vector3.create(17, -1, 21),
    max: Vector3.create(31, 12, 31)
  }
]

export function zoneAt(position: Vector3): ZoneName | null {
  const inside = (zone: Zone): boolean =>
    position.x >= zone.min.x &&
    position.x <= zone.max.x &&
    position.y >= zone.min.y &&
    position.y <= zone.max.y &&
    position.z >= zone.min.z &&
    position.z <= zone.max.z
  return ZONES.find(inside)?.name ?? null
}
