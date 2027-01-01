//! The engine side of the LiveKit streams: one texture per shown source, shared by every screen
//! that shows it and uploaded once per frame, and one audio player per streamer track.

use std::{cell::RefCell, collections::HashMap};

use godot::{
    classes::{
        image::Format, AudioStreamGenerator, AudioStreamGeneratorPlayback, AudioStreamPlayer,
        Image, ImageTexture, Node, Time,
    },
    prelude::*,
};

use crate::{
    comms::livestream::{
        audio_ring::{AudioRing, STREAM_SAMPLE_RATE},
        frame_slot::RgbaFrame,
        StreamSource,
    },
    content::packed_array::PackedByteArrayFromVec,
    godot_classes::{
        dcl_global::DclGlobal,
        dcl_video_player::{VIDEO_STATE_BUFFERING, VIDEO_STATE_LOADING, VIDEO_STATE_PLAYING},
    },
};

/// A still screen share repeats its frame about once a second: only a longer gap is a stall.
const BUFFERING_AFTER_MS: u64 = 3000;
/// Room for a main-thread hitch on top of the target the ring keeps queued.
const AUDIO_BUFFER_SECONDS: f32 = 0.5;

thread_local! {
    static OUTPUT: RefCell<LivestreamOutput> = RefCell::new(LivestreamOutput::default());
}

/// At engine shutdown: see `crate::release_thread_local_engine_objects`.
pub(crate) fn release_engine_objects() {
    OUTPUT.take();
}

#[derive(Default)]
struct LivestreamOutput {
    sources: HashMap<StreamSource, SourceOutput>,
    audio: HashMap<String, StreamAudio>,
}

struct SourceOutput {
    texture: Gd<ImageTexture>,
    /// `(0, 0)` while there is no picture to show.
    size: (u32, u32),
    live: bool,
    last_frame_ms: u64,
}

struct StreamAudio {
    player: Gd<AudioStreamPlayer>,
    playback: Gd<AudioStreamGeneratorPlayback>,
    capacity: usize,
    volume: f32,
}

fn now_ms() -> u64 {
    Time::singleton().get_ticks_msec()
}

fn source_output<'a>(
    sources: &'a mut HashMap<StreamSource, SourceOutput>,
    source: &StreamSource,
) -> &'a mut SourceOutput {
    sources
        .entry(source.clone())
        .or_insert_with(|| SourceOutput {
            texture: ImageTexture::new_gd(),
            size: (0, 0),
            live: false,
            last_frame_ms: 0,
        })
}

/// Uploads the newest frame of `source` and returns its buffer for reuse.
pub fn show_frame(source: &StreamSource, frame: RgbaFrame) -> Vec<u8> {
    OUTPUT.with_borrow_mut(|output| {
        let target = source_output(&mut output.sources, source);
        let data = PackedByteArray::from_vec(&frame.data);
        let Some(image) = Image::create_from_data(
            frame.width as i32,
            frame.height as i32,
            false,
            Format::RGBA8,
            &data,
        ) else {
            return frame.data;
        };
        if target.size == (frame.width, frame.height) {
            target.texture.update(&image);
        } else {
            target.texture.set_image(&image);
            target.size = (frame.width, frame.height);
        }
        target.last_frame_ms = now_ms();
        frame.data
    })
}

/// Without a track behind it a source has no picture: its screens go black and its texture is
/// freed once they stop using it.
pub fn set_live(source: &StreamSource, live: bool) {
    OUTPUT.with_borrow_mut(|output| {
        if live {
            source_output(&mut output.sources, source).live = true;
        } else {
            output.sources.remove(source);
        }
    });
}

/// The state a screen showing `source` reports, and its picture if it has one.
pub fn view(source: &StreamSource) -> (i32, Option<Gd<ImageTexture>>) {
    OUTPUT.with_borrow(|output| match output.sources.get(source) {
        Some(target) if target.live && target.size != (0, 0) => {
            let silent_ms = now_ms().saturating_sub(target.last_frame_ms);
            let state = if silent_ms > BUFFERING_AFTER_MS {
                VIDEO_STATE_BUFFERING
            } else {
                VIDEO_STATE_PLAYING
            };
            (state, Some(target.texture.clone()))
        }
        _ => (VIDEO_STATE_LOADING, None),
    })
}

/// Tops up the player of `track_sid` from its ring.
pub fn play_audio(track_sid: &str, ring: &AudioRing, volume: f32) {
    OUTPUT.with_borrow_mut(|output| {
        if !output.audio.contains_key(track_sid) {
            let Some(audio) = StreamAudio::new() else {
                return;
            };
            output.audio.insert(track_sid.to_string(), audio);
        }
        let Some(audio) = output.audio.get_mut(track_sid) else {
            return;
        };
        audio.set_volume(volume);
        let available = audio.playback.get_frames_available().max(0) as usize;
        let frames = ring.pull(audio.capacity.saturating_sub(available));
        if !frames.is_empty() {
            let buffer = PackedVector2Array::from_iter(
                frames
                    .into_iter()
                    .map(|[left, right]| Vector2::new(left, right)),
            );
            audio.playback.push_buffer(&buffer);
        }
    });
}

pub fn stop_audio(track_sid: &str) {
    OUTPUT.with_borrow_mut(|output| {
        if let Some(mut audio) = output.audio.remove(track_sid) {
            audio.player.queue_free();
        }
    });
}

/// The comms are gone: no source has a track and no audio plays.
pub fn reset() {
    OUTPUT.with_borrow_mut(|output| {
        output.sources.clear();
        for (_, mut audio) in output.audio.drain() {
            audio.player.queue_free();
        }
    });
}

impl StreamAudio {
    fn new() -> Option<Self> {
        let mut generator = AudioStreamGenerator::new_gd();
        generator.set_mix_rate(STREAM_SAMPLE_RATE as f32);
        generator.set_buffer_length(AUDIO_BUFFER_SECONDS);
        let mut player = AudioStreamPlayer::new_alloc();
        player.set_name("LivestreamAudio");
        player.set_bus("Scene");
        player.set_stream(&generator);
        let mut parent = DclGlobal::singleton()
            .bind()
            .scene_runner
            .clone()
            .upcast::<Node>();
        parent.add_child(&player);
        player.play();
        let Some(playback) = player
            .get_stream_playback()
            .and_then(|playback| playback.try_cast::<AudioStreamGeneratorPlayback>().ok())
        else {
            player.queue_free();
            return None;
        };
        let capacity = playback.get_frames_available().max(0) as usize;
        Some(Self {
            player,
            playback,
            capacity,
            volume: -1.0,
        })
    }

    fn set_volume(&mut self, volume: f32) {
        let volume = if volume.is_finite() {
            volume.clamp(0.0, 1.0)
        } else {
            0.0
        };
        if (volume - self.volume).abs() < 0.001 {
            return;
        }
        self.volume = volume;
        let db = if volume <= 0.0 {
            -80.0
        } else {
            (20.0 * volume.log10()).max(-80.0)
        };
        self.player.set_volume_db(db);
    }
}
