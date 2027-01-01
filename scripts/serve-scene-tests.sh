#!/usr/bin/env bash
#
# Builds the scene tests in tests/scene-tests/ as a static realm and serves it on localhost.
# The realm is http://localhost:<port>/scene-explorer-tests (default port 7666).
#
#   scripts/serve-scene-tests.sh              build if the sources changed, then serve
#   scripts/serve-scene-tests.sh --build-only build if the sources changed, then exit
#   scripts/serve-scene-tests.sh --port 8000
#   scripts/serve-scene-tests.sh --production production builds, as the QA World gets them (QA mode)
#
# With SCENE_TESTS_LIVEKIT_URL (e.g. ws://127.0.0.1:7880, from scripts/livestream-test.sh) the realm's
# comms are that LiveKit room instead of offline: each `about` carries a fresh token for a new
# identity, so two clients can join. SCENE_TESTS_LIVEKIT_KEY/_SECRET/_ROOM default to the dev server's.
set -euo pipefail

PORT=7666
SERVE=1
MODE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --port) PORT="$2"; shift 2 ;;
    --build-only) SERVE=0; shift ;;
    --production) MODE="-production"; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

SUITE="$(cd "$(dirname "$0")/../tests/scene-tests" && pwd)"
cd "$SUITE"

# nvm installs are not on PATH in non-interactive shells.
if ! command -v npm >/dev/null 2>&1 && [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
  . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null
fi

hash_of() {
  find "$@" -type f \
    -not -path '*/node_modules/*' -not -path '*/bin/*' -not -name '.DS_Store' -not -name main.crdt \
    -print0 2>/dev/null | LC_ALL=C sort -z | xargs -0 shasum | shasum | cut -d' ' -f1
}

# Each scene is built and exported on its own, and only when its folder changed; a change to what
# they all share (or to the port, which the export embeds) redoes every one. The realm in static/
# is then assembled from the per-scene exports. The hashes and exports live outside static/.
# Production builds keep their own, so switching modes rebuilds nothing.
HASHES=".build-hashes$MODE"
EXPORTS=".exports$MODE"
STATIC="static$MODE"
mkdir -p "$HASHES" "$EXPORTS"
SHARED="$(hash_of testing-library package.json package-lock.json)-port-$PORT"
if [ "$(cat "$HASHES/shared" 2>/dev/null)" != "$SHARED" ]; then
  rm -rf "${HASHES:?}"/scene-* "${EXPORTS:?}"/*
fi

if [ ! -d node_modules ] || [ package-lock.json -nt node_modules ]; then
  npm ci --no-audit --no-fund
fi

build_scene() {
  local scene="$1" hash="$2"
  (cd "$scene" && npx sdk-commands build --skip-install ${MODE:+--production} >/dev/null) || { echo "Building $scene failed" >&2; return 1; }
  rm -rf "${EXPORTS:?}/$scene"
  npx sdk-commands export-static --dir "$scene" --destination "$EXPORTS/$scene" \
    --realmName scene-explorer-tests --baseUrl "http://localhost:$PORT/" >/dev/null || return 1
  echo "$hash" > "$HASHES/scene-$scene"
  echo "Built $scene"
}

PENDING=()
for scene in */; do
  scene="${scene%/}"
  # scene folders are named x,y-name
  [[ "$scene" =~ ^-?[0-9]+,-?[0-9]+- ]] && [ -f "$scene/scene.json" ] || continue
  HASH="$(hash_of "$scene")"
  if [ "$(cat "$HASHES/scene-$scene" 2>/dev/null)" != "$HASH" ] || [ ! -d "$EXPORTS/$scene" ]; then
    PENDING+=("$scene" "$HASH")
  fi
done
CHANGED=0
JOBS="$(sysctl -n hw.ncpu 2>/dev/null || nproc 2>/dev/null || echo 4)"
# In batches of one per core (bash 3.2 on macOS has no `wait -n`).
FAILED=0
PIDS=()
for ((i = 0; i < ${#PENDING[@]}; i += 2)); do
  build_scene "${PENDING[i]}" "${PENDING[i + 1]}" &
  PIDS+=($!)
  CHANGED=1
  if [ "${#PIDS[@]}" -ge "$JOBS" ] || [ $((i + 2)) -ge "${#PENDING[@]}" ]; then
    for pid in "${PIDS[@]}"; do wait "$pid" || FAILED=1; done
    PIDS=()
  fi
done
[ "$FAILED" = 0 ] || { echo "Some scene tests did not build" >&2; exit 1; }
echo "$SHARED" > "$HASHES/shared"

# Scenes removed from the suite leave the realm too.
for exported in "$EXPORTS"/*/; do
  [ -d "$exported" ] || continue
  exported="$(basename "$exported")"
  if [ ! -d "$exported" ]; then
    rm -rf "${EXPORTS:?}/$exported" "$HASHES/scene-$exported"
    CHANGED=1
  fi
done

if [ "$CHANGED" = 1 ] || [ ! -f "$STATIC/scene-explorer-tests/about" ]; then
  python3 -I - "$EXPORTS" "$STATIC" <<'EOF'
import json, os, shutil, sys
exports, static = sys.argv[1], sys.argv[2]
shutil.rmtree(static, ignore_errors=True)
about, urns = None, []
for scene in sorted(os.listdir(exports)):
    root = os.path.join(exports, scene)
    for folder, _, files in os.walk(root):
        relative = os.path.relpath(folder, root)
        os.makedirs(os.path.join(static, relative), exist_ok=True)
        for name in files:
            if relative == "scene-explorer-tests" and name == "about":
                scene_about = json.load(open(os.path.join(folder, name)))
                about = about or scene_about
                urns += scene_about["configurations"]["scenesUrn"]
                continue
            target = os.path.join(static, relative, name)
            if not os.path.exists(target):
                os.link(os.path.join(folder, name), target)
about["configurations"]["scenesUrn"] = urns
# Navigation asks the content server which scene is at the start parcel; a remote one makes every
# run depend on production (and time out when it is slow). The local server answers it.
about["content"]["publicUrl"] = about["configurations"]["scenesUrn"][0].split("baseUrl=")[1].rstrip("/") + "/content"
json.dump(about, open(os.path.join(static, "scene-explorer-tests", "about"), "w"))
print(f"Assembled the realm in {static}/ ({len(urns)} scenes)")
EOF
else
  echo "Scene tests unchanged, reusing $STATIC/"
fi

if [ "$SERVE" = 1 ]; then
  echo "Serving the realm http://localhost:$PORT/scene-explorer-tests"
  # The client asks for every scene at once; `python3 -m http.server` keeps a backlog of 5 and
  # resets the rest, and a scene whose entity request fails never loads.
  exec python3 -I - "$PORT" "$STATIC" <<'EOF'
import base64, functools, hashlib, hmac, http.server, json, os, secrets, sys, time
port, root = int(sys.argv[1]), sys.argv[2]
livekit = os.environ.get("SCENE_TESTS_LIVEKIT_URL")
def livekit_adapter():
    key = os.environ.get("SCENE_TESTS_LIVEKIT_KEY", "devkey")
    secret = os.environ.get("SCENE_TESTS_LIVEKIT_SECRET", "secret")
    room = os.environ.get("SCENE_TESTS_LIVEKIT_ROOM", "livestream-test")
    now = int(time.time())
    claims = {"iss": key, "sub": "0x" + secrets.token_hex(20), "nbf": now - 60, "exp": now + 12 * 3600,
              "video": {"room": room, "roomJoin": True, "canPublish": True, "canSubscribe": True, "canPublishData": True,
                        "canUpdateOwnMetadata": True}}
    encode = lambda raw: base64.urlsafe_b64encode(raw).rstrip(b"=")
    signed = encode(b'{"alg":"HS256","typ":"JWT"}') + b"." + encode(json.dumps(claims).encode())
    token = signed + b"." + encode(hmac.new(secret.encode(), signed, hashlib.sha256).digest())
    return f"livekit:{livekit}?access_token={token.decode()}"
class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128
class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if not (livekit and self.path.split("?")[0] == "/scene-explorer-tests/about"):
            return super().do_GET()
        about = json.load(open(os.path.join(root, "scene-explorer-tests", "about")))
        about["comms"]["fixedAdapter"] = livekit_adapter()
        body = json.dumps(about).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    # The parcel lookup (`POST <content>/entities/active`): no scene outside the realm's own list.
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        found = self.path.endswith("/entities/active")
        self.send_response(200 if found else 404)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", "2" if found else "0")
        self.end_headers()
        if found:
            self.wfile.write(b"[]")
handler = functools.partial(Handler, directory=root)
Server(("127.0.0.1", port), handler).serve_forever()
EOF
fi
