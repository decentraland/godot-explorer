#!/usr/bin/env bash
#
# A real Decentraland stream into a world scene (docs/livestream-testing.md). It asks the
# comms-gatekeeper for the scene's stream key, as a scene's admin panel does, and sends the test
# picture of scripts/livestream/publish.py to it over RTMP with ffmpeg, as OBS would.
#
#   scripts/livestream-world.sh deploy <world>              deploys the livekit-stream scene (56,-54)
#   scripts/livestream-world.sh stream --rtmp <url>/<key>   streams with the key of an admin panel
#   scripts/livestream-world.sh stream <world> [x,y]        asks for the key of the scene on x,y
#
# deploy signs in the browser with the world's owner or an account with its Deployment permission.
# `stream <world>` signs with DCL_PRIVATE_KEY (owner, scene admin, or Deployment or Streaming
# permission). `--seconds N` ends the stream after N seconds, Ctrl-C too.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENV="$ROOT/.bin/livestream-venv"
SCENE_TESTS="$ROOT/tests/scene-tests"
SCENE="$SCENE_TESTS/56,-54-livekit-stream"

usage() { sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

python_venv() {
  if [ ! -x "$VENV/bin/python" ]; then
    PYTHON="$(command -v python3.13 || command -v python3.12 || command -v python3.11 || command -v python3)"
    "$PYTHON" -m venv "$VENV"
  fi
  "$VENV/bin/python" -c "import eth_account" 2>/dev/null || "$VENV/bin/pip" install -q "eth-account==0.13.7"
}

world_py() { "$VENV/bin/python" -I "$ROOT/scripts/livestream/world.py" "$@"; }

deploy() {
  local world="$1"
  [ -x "$SCENE_TESTS/node_modules/.bin/sdk-commands" ] || (cd "$SCENE_TESTS" && npm ci)
  # A copy next to the scene, so it resolves the same node_modules, with the world in scene.json.
  local copy="$SCENE_TESTS/.world-deploy"
  rm -rf "$copy" && mkdir -p "$copy"
  trap "rm -rf '$copy'" EXIT
  rsync -a --exclude bin --exclude node_modules "$SCENE/" "$copy/livekit-stream/"
  "$VENV/bin/python" -I - "$copy/livekit-stream/scene.json" "$world" <<'EOF'
import json, sys
path, world = sys.argv[1], sys.argv[2]
scene = json.load(open(path))
scene["worldConfiguration"] = {"name": world}
# The scene tests share a thumbnail path with no file behind it, which a world deploy refuses.
scene["display"].pop("navmapThumbnail", None)
json.dump(scene, open(path, "w"), indent=2)
EOF
  local sdk="$SCENE_TESTS/node_modules/.bin/sdk-commands"
  # A production build is the scene's QA mode: without it the screens and the QA panel stay hidden.
  "$sdk" build --skip-install --production --dir "$copy/livekit-stream"
  # --multi-scene keeps the world's other scenes: without it sdk-commands deletes them all. It signs
  # with DCL_PRIVATE_KEY when set, otherwise on its linker page in the browser.
  "$sdk" deploy --dir "$copy/livekit-stream" --skip-build --multi-scene --yes \
    --target-content https://worlds-content-server.decentraland.org
}

stream() {
  local target="" world="" parcel="56,-54" seconds=()
  while [ $# -gt 0 ]; do
    case "$1" in
      --rtmp) target="$2"; shift 2 ;;
      --seconds) seconds=(-t "$2"); shift 2 ;;
      -*) usage ;;
      *) if [ -z "$world" ]; then world="$1"; else parcel="$1"; fi; shift ;;
    esac
  done
  if [ -z "$target" ]; then
    [ -n "$world" ] || usage
    local access
    access="$(world_py stream-key "$world" "$parcel")"
    target="$(printf '%s' "$access" | "$VENV/bin/python" -I -c 'import json,sys; a=json.load(sys.stdin); print(a["url"].rstrip("/") + "/" + a["key"])')"
  fi
  command -v ffmpeg >/dev/null || { echo "needs ffmpeg: brew install ffmpeg" >&2; exit 1; }

  # publish.py's picture at 1280x720: the band flashes at each second, the bar crosses every 2 s,
  # the squares count seconds in binary. Sound: 440 Hz left, a beep on the right with each flash.
  local squares="" bit left
  for bit in 0 1 2 3 4 5 6 7; do
    left=$((26 + bit * 79))
    squares+=",drawbox=x=$left:y=641:w=53:h=53:color=0x464646:t=fill"
    squares+=",drawbox=x=$left:y=641:w=53:h=53:color=white:t=fill:enable='eq(mod(floor(t/$((1 << (7 - bit)))),2),1)'"
  done
  local graph="color=c=0x224272:s=1280x720:r=30[bg];color=c=white:s=32x524:r=30[bar];"
  graph+="[bg]drawbox=x=0:y=0:w=iw:h=90:color=0x282828:t=fill"
  graph+=",drawbox=x=0:y=0:w=iw:h=90:color=white:t=fill:enable='lt(mod(t,1),0.1)'[base];"
  graph+="[base][bar]overlay=x='trunc(mod(t,2)/2*(W-w))':y=90:eval=frame${squares}[out0];"
  graph+="aevalsrc='0.15*sin(2*PI*440*t)|0.3*sin(2*PI*880*t)*lt(mod(t,1),0.1)':s=48000:c=stereo[out1]"

  local format=flv
  case "$target" in rtmp://* | rtmps://*) ;; *) format="${target##*.}" ;; esac
  echo "streaming 1280x720@30 + stereo audio${world:+ into $world $parcel}; Ctrl-C ends it" >&2
  ffmpeg -hide_banner -loglevel warning -stats -re -f lavfi -i "$graph" ${seconds[@]+"${seconds[@]}"} \
    -c:v libx264 -preset veryfast -tune zerolatency -pix_fmt yuv420p -g 60 -keyint_min 60 \
    -b:v 2500k -maxrate 2500k -bufsize 5000k -c:a aac -b:a 128k -ar 48000 -ac 2 \
    -f "$format" "$target"
}

case "${1:-}" in
  deploy) [ $# -eq 2 ] || usage; python_venv; deploy "$2" ;;
  stream) shift; python_venv; stream "$@" ;;
  *) usage ;;
esac
