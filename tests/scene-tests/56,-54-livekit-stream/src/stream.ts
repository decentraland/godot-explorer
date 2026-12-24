import {
  type Entity,
  Material,
  MeshRenderer,
  TextShape,
  Transform,
  VideoEvent,
  VideoPlayer,
  VideoState,
  engine
} from '@dcl/sdk/ecs'
import { Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { getActiveVideoStreams } from '~system/CommsApi'
import { getRealm } from '~system/Runtime'
import { signedFetch } from '~system/SignedFetch'

export const CURRENT_STREAM = 'livekit-video://current-stream'

export type Stream = { identity: string; trackSid: string; sourceType: number }

/** The newest state the explorer reported for a video player, or undefined before any. */
export function videoState(entity: Entity): VideoState | undefined {
  let newest: { timestamp: number; state: VideoState } | undefined
  for (const event of VideoEvent.get(entity).values()) {
    if (newest === undefined || newest.timestamp < event.timestamp) newest = event
  }
  return newest?.state
}

const STATE_NAMES: Record<number, string> = {
  [VideoState.VS_NONE]: 'NONE',
  [VideoState.VS_ERROR]: 'ERROR',
  [VideoState.VS_LOADING]: 'LOADING',
  [VideoState.VS_READY]: 'READY',
  [VideoState.VS_PLAYING]: 'PLAYING',
  [VideoState.VS_BUFFERING]: 'BUFFERING',
  [VideoState.VS_SEEKING]: 'SEEKING',
  [VideoState.VS_PAUSED]: 'PAUSED'
}

export function stateName(state: VideoState | undefined): string {
  return state === undefined ? 'NO EVENT' : STATE_NAMES[state] ?? String(state)
}

/** A plane showing `src` (when given), facing the spawn point. */
export function addScreen(src: string | undefined, position: Vector3, width: number, yaw = 0): Entity {
  const screen = engine.addEntity()
  Transform.create(screen, {
    position,
    rotation: Quaternion.fromEulerDegrees(0, yaw, 0),
    scale: Vector3.create(width, (width * 9) / 16, 1)
  })
  MeshRenderer.setPlane(screen)
  if (src !== undefined) VideoPlayer.create(screen, { src, playing: true, volume: 1 })
  Material.setPbrMaterial(screen, {
    texture: Material.Texture.Video({ videoPlayerEntity: screen }),
    emissiveTexture: Material.Texture.Video({ videoPlayerEntity: screen }),
    emissiveColor: Color4.White(),
    emissiveIntensity: 1,
    roughness: 1,
    specularIntensity: 0,
    metallic: 0
  })
  return screen
}

/** A label over the screen with its source and the state the explorer reports. */
export function addLabel(screen: Entity, describe: () => string): void {
  const { position, scale, rotation } = Transform.get(screen)
  const label = engine.addEntity()
  Transform.create(label, {
    position: Vector3.create(position.x, position.y + scale.y / 2 + 0.4, position.z),
    rotation
  })
  TextShape.create(label, { text: '', fontSize: 2, textColor: Color4.White() })
  engine.addSystem(() => {
    const text = describe()
    if (TextShape.get(label).text !== text) TextShape.getMutable(label).text = text
  })
}

let streams: Stream[] = []
let asking = false
let lastAsked = -Infinity

/** `getActiveVideoStreams`, asked every 2 s; `listed()` is the last answer. */
export function followActiveStreams(): void {
  let elapsed = 0
  engine.addSystem((dt) => {
    elapsed += dt
    if (asking || elapsed - lastAsked < 2) return
    asking = true
    lastAsked = elapsed
    getActiveVideoStreams({})
      .then((answer) => {
        streams = Array.isArray(answer?.streams) ? answer.streams : []
      })
      .catch((error) => {
        console.log('getActiveVideoStreams failed', error)
      })
      .finally(() => {
        asking = false
      })
  })
}

export function listed(): readonly Stream[] {
  return streams
}

let streamKey = ''

/** The last stream key answer, as text for the QA panel; '' before any. */
export function streamKeyText(): string {
  return streamKey
}

/**
 * The admin panel's request for this scene's RTMP url and key, as @dcl/sdk's cast module sends it.
 * The gatekeeper answers to the world's owner, the scene's admins and Deployment or Streaming grants.
 */
export function askStreamKey(): void {
  streamKey = 'asking the comms-gatekeeper...'
  getRealm({})
    .then(({ realmInfo }) => {
      const tld = /\/\/(?:[a-z0-9-]+\.)*decentraland\.(org|zone|today)\b/i.exec(realmInfo?.baseUrl ?? '')?.[1]
      const url = `https://comms-gatekeeper.decentraland.${tld ?? 'org'}/scene-stream-access`
      return signedFetch({ url, init: { method: 'POST', headers: {} } })
    })
    .then(({ status, body }) => {
      const answer = status >= 200 && status < 300 ? JSON.parse(body) : undefined
      if (typeof answer?.streaming_key !== 'string') {
        streamKey = `comms-gatekeeper answered ${status}: ${body}`
        return
      }
      const until = new Date(answer.ends_at).toISOString().slice(0, 16).replace('T', ' ')
      streamKey = `url: ${answer.streaming_url}\nkey: ${answer.streaming_key}\nvalid until ${until} UTC`
    })
    .catch((error) => {
      streamKey = `stream key request failed: ${error}`
    })
}
