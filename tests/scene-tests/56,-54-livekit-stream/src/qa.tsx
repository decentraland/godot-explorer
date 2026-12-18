import ReactEcs, { Button, Label, UiEntity } from '@dcl/sdk/react-ecs'
import { type Entity, VideoPlayer, engine } from '@dcl/sdk/ecs'
import { Color4, Vector3 } from '@dcl/sdk/math'
import { isQaMode } from 'testing-library/src/qa/panel'
import {
  CURRENT_STREAM,
  addLabel,
  addScreen,
  askStreamKey,
  followActiveStreams,
  listed,
  stateName,
  streamKeyText,
  videoState
} from './stream'

export const STREAM_STEPS = [
  'Start a stream into this scene (docs/livestream-testing.md). In a world, signed in as its owner or with Streaming permission: tap STREAM KEY and send RTMP to that url and key, with OBS or scripts/livestream-world.sh stream --rtmp <url>/<key>. Locally: scripts/livestream-test.sh.',
  'Tap Hide and face north: the big screen and the small left one show the same stream, moving smoothly, and both read PLAYING. The sound plays once, not doubled.',
  'The right screen shows the track listed under current-stream in this panel and reads PLAYING.',
  'Tap Show, then PAUSE: the three screens turn black and read PAUSED, the sound stops. Tap PLAY: picture and sound are back within 2 seconds.',
  'Tap MUTE: the sound stops and the picture keeps playing. Tap UNMUTE: the sound is back.',
  'Walk out of the scene (south): the sound stops. Walk back in: picture and sound return.',
  'Stop the stream: within 2 seconds every screen turns black and reads LOADING. Start it again: they play again.'
]

const screens: Entity[] = []
let named: Entity | undefined
let playing = true
let volume = 1

function apply(): void {
  for (const screen of [...screens, ...(named === undefined ? [] : [named])]) {
    const player = VideoPlayer.getMutableOrNull(screen)
    if (player === null) continue
    player.playing = playing
    player.volume = volume
  }
}

/** The right screen follows the first track `getActiveVideoStreams` names. */
function followNamedTrack(screen: Entity): void {
  engine.addSystem(() => {
    const track = listed().find((stream) => stream.trackSid !== CURRENT_STREAM)
    const current = VideoPlayer.getOrNull(screen)
    if (track === undefined || current?.src === track.trackSid) return
    VideoPlayer.createOrReplace(screen, { src: track.trackSid, playing, volume })
  })
}

/** In QA mode: three screens on the stream, with their states over them. */
export function showStreamScreens(): void {
  if (!isQaMode) return
  followActiveStreams()
  const big = addScreen(CURRENT_STREAM, Vector3.create(8, 4.2, 14.5), 10)
  const small = addScreen(CURRENT_STREAM, Vector3.create(2.2, 2.2, 10), 3.6, -60)
  named = addScreen(undefined, Vector3.create(13.8, 2.2, 10), 3.6, 60)
  screens.push(big, small)
  addLabel(big, () => `current-stream: ${stateName(videoState(big))}`)
  addLabel(small, () => `current-stream: ${stateName(videoState(small))}`)
  const right = named
  addLabel(right, () => {
    const src = VideoPlayer.getOrNull(right)?.src
    return src === undefined ? 'named track: none listed' : `named track: ${stateName(videoState(right))}`
  })
  followNamedTrack(right)
}

export function StreamControls(): ReactEcs.JSX.Element {
  const buttons: Array<[string, () => void]> = [
    [
      playing ? 'PAUSE' : 'PLAY',
      () => {
        playing = !playing
        apply()
      }
    ],
    [
      volume > 0 ? 'MUTE' : 'UNMUTE',
      () => {
        volume = volume > 0 ? 0 : 1
        apply()
      }
    ],
    ['STREAM KEY', askStreamKey]
  ]
  const rows = listed()
  const key = streamKeyText()
  return (
    <UiEntity uiTransform={{ width: '100%', flexDirection: 'column', margin: { top: 12 } }}>
      <UiEntity uiTransform={{ width: '100%', flexDirection: 'row' }}>
        {buttons.map(([label, onPress]) => (
          <Button
            key={label}
            value={label}
            variant="primary"
            fontSize={16}
            uiTransform={{ width: 130, height: 44, margin: { right: 8, bottom: 8 } }}
            onMouseDown={onPress}
          />
        ))}
      </UiEntity>
      {key === '' ? null : (
        <Label
          value={key}
          fontSize={18}
          color={Color4.Green()}
          textAlign="top-left"
          textWrap="wrap"
          uiTransform={{ width: '100%', margin: { bottom: 8 } }}
        />
      )}
      <Label
        value={`getActiveVideoStreams: ${rows.length} rows`}
        fontSize={14}
        color={Color4.Yellow()}
        textAlign="top-left"
        uiTransform={{ width: '100%' }}
      />
      {rows.map((row, index) => (
        <Label
          key={index}
          value={`${row.trackSid} (source ${row.sourceType})`}
          fontSize={13}
          color={Color4.White()}
          textAlign="top-left"
          textWrap="wrap"
          uiTransform={{ width: '100%' }}
        />
      ))}
    </UiEntity>
  )
}
