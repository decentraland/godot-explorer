"""Publishes a synthetic stream into a LiveKit room, as a Cast streamer would.

The picture shows what a screen must get right: a bar that crosses the frame every 2 seconds
(smoothness), the seconds counted in binary by the squares at the bottom (a frozen frame stops
counting), and a white band that flashes at each second. The sound is stereo: a 440 Hz tone on the
left, and on the right a beep with each flash (sync). Stop it with Ctrl-C or `--seconds`: the
tracks are unpublished, which is how a stream ends.

    python publish.py                                   # camera of stream:test-place:harness
    python publish.py --identity presentation-bot:qa    # a presentation takes the current stream
    python publish.py --source screenshare --seconds 20
"""

import argparse
import asyncio
import colorsys
import math
import signal
import struct
import time

from livekit import api, rtc

SAMPLE_RATE = 48000
CHUNK = SAMPLE_RATE // 100  # 10 ms


def arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="ws://127.0.0.1:7880")
    parser.add_argument("--key", default="devkey")
    parser.add_argument("--secret", default="secret")
    parser.add_argument("--room", default="livestream-test")
    parser.add_argument("--identity", default="stream:test-place:harness")
    parser.add_argument("--source", choices=["camera", "screenshare"], default="camera")
    parser.add_argument("--size", default="1280x720")
    parser.add_argument("--fps", type=int, default=30)
    parser.add_argument("--hue", type=float, default=0.6, help="background hue, 0 to 1, to tell publishers apart")
    parser.add_argument("--no-audio", action="store_true")
    parser.add_argument("--seconds", type=float, default=0, help="stop after this long (0: until Ctrl-C)")
    return parser.parse_args()


class Picture:
    def __init__(self, width: int, height: int, hue: float):
        self.width, self.height = width, height
        r, g, b = (int(c * 255) for c in colorsys.hsv_to_rgb(hue, 0.7, 0.45))
        self.band_rows = height // 8
        self.base = bytearray(bytes((r, g, b, 255)) * (width * height))
        self.base[: width * self.band_rows * 4] = bytes((40, 40, 40, 255)) * (width * self.band_rows)
        self.white_band = bytes((255, 255, 255, 255)) * (width * self.band_rows)
        self.bar_width = max(width // 40, 2)
        self.white_bar = bytes((255, 255, 255, 255)) * self.bar_width
        self.square = max(width // 24, 4)
        self.square_on = bytes((255, 255, 255, 255)) * self.square
        self.square_off = bytes((70, 70, 70, 255)) * self.square

    def draw(self, elapsed: float) -> bytes:
        w, frame = self.width, bytearray(self.base)
        if elapsed % 1 < 0.1:
            frame[: len(self.white_band)] = self.white_band
        x = int((elapsed % 2) / 2 * (w - self.bar_width))
        for y in range(self.band_rows, self.height - 2 * self.square):
            start = (y * w + x) * 4
            frame[start : start + len(self.white_bar)] = self.white_bar
        seconds = int(elapsed)
        top = self.height - int(1.5 * self.square)
        for bit in range(8):
            row = self.square_on if seconds >> (7 - bit) & 1 else self.square_off
            left = self.square // 2 + bit * int(1.5 * self.square)
            for y in range(top, top + self.square):
                start = (y * w + left) * 4
                frame[start : start + len(row)] = row
        return bytes(frame)


def one_second_of_sound() -> bytes:
    samples = []
    for i in range(SAMPLE_RATE):
        t = i / SAMPLE_RATE
        left = 0.15 * math.sin(2 * math.pi * 440 * t)
        right = 0.3 * math.sin(2 * math.pi * 880 * t) if t < 0.1 else 0.0
        samples += (int(left * 32767), int(right * 32767))
    return struct.pack(f"<{len(samples)}h", *samples)


async def send_video(source: rtc.VideoSource, picture: Picture, fps: int, start: float, stop: asyncio.Event):
    frame_index = 0
    while not stop.is_set():
        elapsed = time.monotonic() - start
        data = picture.draw(elapsed)
        source.capture_frame(rtc.VideoFrame(picture.width, picture.height, rtc.VideoBufferType.RGBA, data))
        frame_index += 1
        await asyncio.sleep(max(0.0, start + frame_index / fps - time.monotonic()))


async def send_audio(source: rtc.AudioSource, start: float, stop: asyncio.Event):
    second = one_second_of_sound()
    chunk_bytes = CHUNK * 2 * 2
    chunk_index = 0
    while not stop.is_set():
        offset = (chunk_index % 100) * chunk_bytes
        await source.capture_frame(rtc.AudioFrame(second[offset : offset + chunk_bytes], SAMPLE_RATE, 2, CHUNK))
        chunk_index += 1
        await asyncio.sleep(max(0.0, start + chunk_index / 100 - time.monotonic()))


async def main() -> None:
    args = arguments()
    width, height = (int(n) for n in args.size.split("x"))
    token = (
        api.AccessToken(args.key, args.secret)
        .with_identity(args.identity)
        .with_grants(api.VideoGrants(room_join=True, room=args.room))
        .to_jwt()
    )
    room = rtc.Room()
    await room.connect(args.url, token)
    print(f"{args.identity} joined {args.room} on {args.url}", flush=True)

    screenshare = args.source == "screenshare"
    video = rtc.VideoSource(width, height, is_screencast=screenshare)
    video_track = rtc.LocalVideoTrack.create_video_track("stream-video", video)
    await room.local_participant.publish_track(
        video_track,
        rtc.TrackPublishOptions(
            source=rtc.TrackSource.SOURCE_SCREENSHARE if screenshare else rtc.TrackSource.SOURCE_CAMERA,
            simulcast=True,
            video_encoding=rtc.VideoEncoding(max_framerate=args.fps, max_bitrate=3_000_000),
        ),
    )
    tasks = []
    stop = asyncio.Event()
    start = time.monotonic()
    tasks.append(asyncio.create_task(send_video(video, Picture(width, height, args.hue), args.fps, start, stop)))
    if not args.no_audio:
        audio = rtc.AudioSource(SAMPLE_RATE, 2, queue_size_ms=100)
        audio_track = rtc.LocalAudioTrack.create_audio_track("stream-audio", audio)
        await room.local_participant.publish_track(
            audio_track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
        )
        tasks.append(asyncio.create_task(send_audio(audio, start, stop)))
    print(f"publishing {args.source} {width}x{height}@{args.fps}" + ("" if args.no_audio else " + stereo audio"), flush=True)

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop.set)
    if args.seconds > 0:
        loop.call_later(args.seconds, stop.set)
    await stop.wait()
    await asyncio.gather(*tasks)
    # Without the server (stopped first) there is nothing to unpublish from.
    if room.isconnected():
        for publication in list(room.local_participant.track_publications.values()):
            await room.local_participant.unpublish_track(publication.sid)
        await room.disconnect()
    print("stream ended", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
