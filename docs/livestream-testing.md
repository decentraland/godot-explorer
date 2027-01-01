# LiveKit stream testing

A scene shows a Cast or a stream on a `VideoPlayer` whose `src` is `livekit-video://current-stream`
(the stream the explorer picks: presentation bot, then an unmuted screen share, then the active
speaker with video, then the first video track) or `livekit-video://<identity>/<sid>` (one track,
as `getActiveVideoStreams` lists it). The code is in `lib/crates/dcl_engine/src/comms/livestream/`
and `src/av/livestream_output.rs`.

What the explorer guarantees, and what the tools below check:

- A video track is subscribed only while a playing screen in the player's scene (or a global scene)
  shows it; every streamer's audio is heard while any such screen exists. Leaving the scene
  unsubscribes everything.
- Every screen showing the same source shares one texture; each streamer audio track plays once, at
  the loudest of those screens' volume.
- Only the newest decoded frame reaches the screen: a slow main thread drops frames instead of
  queueing them, and the conversion runs off the room's thread.
- When the shown track ends, the screens turn black and report `LOADING`; when the stream switches
  to another track, they keep the last picture until the new one arrives. `BUFFERING` after 3 s
  without frames, `PAUSED` when not playing or outside the scene.

## Unit tests

```bash
cd lib && cargo test -p dclgodot --lib livestream
```

Track selection, which tracks are subscribed when, the frame slot (newest frame wins, buffers
reused), the audio ring (latency target, backlog drop) and the `getActiveVideoStreams` rows.

## A local stream on desktop

Needs `brew install livekit` (the server); the first run makes a Python venv in `.bin/` with the
LiveKit SDK.

```bash
scripts/livestream-test.sh                                                  # terminal 1
SCENE_TESTS_LIVEKIT_URL=ws://127.0.0.1:7880 scripts/qa-scene.sh livekit-stream   # terminal 2
```

The first starts a LiveKit dev server and publishes a synthetic stream as `stream:test-place:harness`
into the room `livestream-test`. With `SCENE_TESTS_LIVEKIT_URL` the scene-test realm's comms are
that room (each client gets its own token). The `livekit-stream` scene (56,-54) shows three screens
and lists its QA steps; the panel's buttons pause and mute them and show what
`getActiveVideoStreams` answers.

The picture tells what is wrong at a glance:

| You see | Means |
|---|---|
| the white bar crosses smoothly every 2 s | frames arrive at the stream's rate |
| the squares at the bottom count seconds in binary | the picture is live (a frozen frame stops counting) |
| the top band flashes with each beep in the right ear | audio and video are in sync |
| a steady 440 Hz tone in the left ear only | stereo is kept |

More publishers, each in its own terminal (the server is shared):

```bash
scripts/livestream-test.sh --identity presentation-bot:qa --hue 0.1   # takes current-stream
scripts/livestream-test.sh --identity stream:test-place:2 --source screenshare --hue 0.3
scripts/livestream-test.sh --seconds 15                                # the stream ends after 15 s
```

The scene's automated tests (`scripts/ci/scene-tests.sh --scene livekit-stream`) run without a
stream: scene tests hold comms for the whole run. They check `getActiveVideoStreams` and that the
screens wait in `LOADING` and report `PAUSED`.

`--rust-log="dclgodot::comms::livestream=debug,warn"` logs every 10 s the tracks, the current
stream, and per subscribed track the frames published, replaced (dropped before the main thread
took them) and taken, and the audio pushed, dropped and pulled.

## On an Android phone

The phone needs the realm over USB and the LiveKit server over Wi-Fi (media is UDP, which
`adb reverse` does not carry), so phone and Mac share a network:

```bash
scripts/livestream-test.sh                    # prints the LAN url, e.g. ws://192.168.1.20:7880
SCENE_TESTS_LIVEKIT_URL=ws://192.168.1.20:7880 scripts/serve-scene-tests.sh --production --port 7667
adb reverse tcp:7667 tcp:7667
adb shell am start -a android.intent.action.VIEW \
  -d "decentraland://open?realm=http://localhost:7667/scene-explorer-tests\&position=56,-54"
```

## A real stream in a world

The path a creator's stream takes: the scene's admin panel asks the comms-gatekeeper for a stream
key, OBS sends RTMP to LiveKit Ingress, and every explorer in the scene's room gets the track as
`current-stream`. `scripts/livestream-world.sh` plays OBS with `ffmpeg`, with the same picture and
sound as above:

```bash
scripts/livestream-world.sh deploy kuruk.dcl.eth             # the livekit-stream scene on 56,-54
scripts/livestream-world.sh stream --rtmp <url>/<key>        # Ctrl-C ends the stream
```

`deploy` keeps the world's other scenes and signs in the browser, with the world's owner or an
account with its Deployment permission. The key comes from the scene: open it in the world signed
in as the owner or an account with Streaming permission (the phone, since desktop signs in as a
guest) and tap STREAM KEY in its QA panel. The panel shows the RTMP url and key, which last four
days. A script can ask for them too, `stream kuruk.dcl.eth [x,y]`, signed with a `DCL_PRIVATE_KEY`
that has those permissions: the auth server gives a browser sign-in only to an app that opens
`decentraland://` links.

Open the world at the scene on a phone with
`decentraland://open?realm=kuruk.dcl.eth&position=56,-54`, or on desktop with
`.bin/godot/godot4_bin --path godot --realm kuruk.dcl.eth --location 56,-54`.
