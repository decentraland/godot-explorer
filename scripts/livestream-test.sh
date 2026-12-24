#!/usr/bin/env bash
#
# A local LiveKit stream for the `livekit-video://` screens (docs/livestream-testing.md): a LiveKit
# server in dev mode and a publisher sending a synthetic stream into the room `livestream-test`.
#
#   scripts/livestream-test.sh                        the server (unless one runs) and a publisher
#   scripts/livestream-test.sh --identity presentation-bot:qa --hue 0.1   a second publisher
#   scripts/livestream-test.sh --server-only
#
# Other options go to scripts/livestream/publish.py (--source screenshare, --seconds 20, --no-audio).
# Ctrl-C ends the stream, and stops the server when this run started it.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENV="$ROOT/.bin/livestream-venv"
SERVER_ONLY=0
ARGS=()
for arg in "$@"; do
  if [ "$arg" = --server-only ]; then SERVER_ONLY=1; else ARGS+=("$arg"); fi
done

PIDS=()
cleanup() { for pid in ${PIDS[@]+"${PIDS[@]}"}; do kill "$pid" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM

if ! nc -z 127.0.0.1 7880 2>/dev/null; then
  command -v livekit-server >/dev/null || { echo "needs livekit-server: brew install livekit" >&2; exit 1; }
  mkdir -p "$ROOT/.bin"
  # Bound to every interface so a phone on the same network can join; the dev keys are public.
  livekit-server --dev --bind 0.0.0.0 >"$ROOT/.bin/livekit-server.log" 2>&1 &
  PIDS+=($!)
  for _ in $(seq 1 20); do nc -z 127.0.0.1 7880 2>/dev/null && break; sleep 0.5; done
  LAN="$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | cut -d' ' -f1 || true)"
  echo "LiveKit dev server: ws://127.0.0.1:7880${LAN:+ (phones: ws://$LAN:7880)}, log in .bin/livekit-server.log"
fi
if [ "$SERVER_ONLY" = 1 ]; then
  [ "${#PIDS[@]}" -gt 0 ] && wait "${PIDS[0]}"
  exit 0
fi

if [ ! -x "$VENV/bin/python" ]; then
  PYTHON="$(command -v python3.13 || command -v python3.12 || command -v python3.11 || command -v python3)"
  "$PYTHON" -m venv "$VENV"
  "$VENV/bin/pip" install -q "livekit==1.3.0" "livekit-api==2.0.1"
fi
"$VENV/bin/python" -I "$ROOT/scripts/livestream/publish.py" ${ARGS[@]+"${ARGS[@]}"} &
PIDS+=($!)
wait "${PIDS[${#PIDS[@]}-1]}"
