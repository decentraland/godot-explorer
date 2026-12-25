import { engine, type ISchema } from '@dcl/sdk/ecs'
import { PBAvatarMovement } from '@dcl/ecs/dist/components/generated/pb/decentraland/sdk/components/avatar_movement.gen'
import { PBAvatarMovementInfo } from '@dcl/ecs/dist/components/generated/pb/decentraland/sdk/components/avatar_movement_info.gen'
import {
  Vector2,
  Vector3
} from '@dcl/ecs/dist/components/generated/pb/decentraland/common/vectors.gen'
import _m0 from 'protobufjs/minimal'

// @dcl/sdk 7.35 generates the movement components without exporting them, and predates the last
// fields of the info, `move_stick` (dcl-one#5359) among them. This file goes away once it has both.

export type Stick = { x: number; y: number }
export type MovementInfo = PBAvatarMovementInfo & {
  /** The pushes on the player since the last update, which the scene that moves it has to add. */
  legacyImpulse?: Vector3
  legacyForce?: Vector3
  /** This scene moves the player. */
  controlled: boolean
  /** x to the right and y forward, up to a length of 1. Missing at rest and when keys move the player. */
  moveStick?: Stick
}

type Codec<T> = {
  encode: (value: T) => _m0.Writer
  decode: (bytes: Uint8Array, length?: number) => T
}

function schema<T>({ encode, decode }: Codec<T>): ISchema<T> {
  return {
    serialize: (value, builder) => {
      builder.writeBuffer(encode(value as T).finish(), false)
    },
    deserialize: (reader) => decode(reader.buffer(), reader.remainingBytes()),
    create: () => decode(new Uint8Array()),
    jsonSchema: {
      type: 'object',
      properties: {},
      serializationType: 'protocol-buffer'
    }
  }
}

function decodeInfo(bytes: Uint8Array, length?: number): MovementInfo {
  const info: MovementInfo = {
    ...PBAvatarMovementInfo.decode(bytes, length),
    controlled: false
  }
  const reader = _m0.Reader.create(bytes)
  const end = length ?? reader.len
  while (reader.pos < end) {
    const tag = reader.uint32()
    switch (tag >>> 3) {
      case 11:
        info.legacyImpulse = Vector3.decode(reader, reader.uint32())
        break
      case 12:
        info.legacyForce = Vector3.decode(reader, reader.uint32())
        break
      case 16:
        info.controlled = reader.bool()
        break
      case 17:
        info.moveStick = Vector2.decode(reader, reader.uint32())
        break
      default:
        reader.skipType(tag & 7)
    }
  }
  return info
}

export const AvatarMovement = engine.defineComponentFromSchema(
  'core::AvatarMovement',
  schema(PBAvatarMovement)
)
export const AvatarMovementInfo = engine.defineComponentFromSchema(
  'core::AvatarMovementInfo',
  schema({ encode: PBAvatarMovementInfo.encode, decode: decodeInfo })
)

/** What the engine did with the player; missing where the client does not let scenes drive it. */
export function movementInfo(): MovementInfo | null {
  return AvatarMovementInfo.getOrNull(
    engine.PlayerEntity
  ) as MovementInfo | null
}
