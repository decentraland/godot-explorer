import { engine, type ISchema } from '@dcl/sdk/ecs'
import type { Vector3 } from '@dcl/sdk/math'

// @dcl/sdk 7.31 predates `physics_vector` (dcl-one#4496), so this scene defines the two push
// components itself and writes their protobuf by hand. Keep the SDK's `Physics`,
// `PhysicsCombinedImpulse` and `PhysicsCombinedForce` out of this scene: whichever definition
// registers first owns the component id.

export type Push = { legacy?: Vector3; physics?: Vector3 }
type PushValue = Push & { eventId: number }

function writeVarint(out: number[], value: number): void {
  while (value > 0x7f) {
    out.push((value & 0x7f) | 0x80)
    value >>>= 7
  }
  out.push(value)
}

/** A `decentraland.common.Vector3` field: x, y and z as fixed32 floats. */
function writeVector(out: number[], field: number, vector: Vector3 | undefined): void {
  if (vector === undefined) return
  const body = new Uint8Array(15)
  const view = new DataView(body.buffer)
  ;[vector.x, vector.y, vector.z].forEach((value, index) => {
    body[index * 5] = ((index + 1) << 3) | 5
    view.setFloat32(index * 5 + 1, value, true)
  })
  out.push((field << 3) | 2, body.length, ...body)
}

function pushSchema(physicsField: number, withEventId: boolean): ISchema<PushValue> {
  return {
    serialize(value, builder) {
      const out: number[] = []
      writeVector(out, 1, value.legacy)
      if (withEventId) {
        out.push((2 << 3) | 0)
        writeVarint(out, value.eventId)
      }
      writeVector(out, physicsField, value.physics)
      builder.writeBuffer(new Uint8Array(out), false)
    },
    // The explorer never sends these back to the scene.
    deserialize: () => ({ eventId: 0 }),
    create: () => ({ eventId: 0 }),
    jsonSchema: { type: 'object', properties: {}, serializationType: 'protocol-buffer' }
  }
}

// PBPhysicsCombinedImpulse: vector = 1, event_id = 2, physics_vector = 3.
const impulseSchema = pushSchema(3, true)
const Impulse = engine.defineComponentFromSchema('core::PhysicsCombinedImpulse', impulseSchema)
// PBPhysicsCombinedForce: vector = 1, physics_vector = 2.
const forceSchema = pushSchema(2, false)
const Force = engine.defineComponentFromSchema('core::PhysicsCombinedForce', forceSchema)
// An id already taken hands back the earlier definition without a word, and every physics case
// would then measure the legacy rules.
if (Impulse.schema !== impulseSchema || Force.schema !== forceSchema) {
  throw new Error('the SDK defined the push components first: keep Physics out of this scene')
}

let eventId = 0

/** One impulse on the player: `legacy` under the Unity explorer's rules, `physics` under the physical ones. */
export function applyImpulse(push: Push): void {
  Impulse.createOrReplace(engine.PlayerEntity, { ...push, eventId: ++eventId })
}

/** A steady force on the player until `removeForce`. */
export function setForce(push: Push): void {
  Force.createOrReplace(engine.PlayerEntity, { ...push, eventId: 0 })
}

export function removeForce(): void {
  Force.deleteFrom(engine.PlayerEntity)
}
