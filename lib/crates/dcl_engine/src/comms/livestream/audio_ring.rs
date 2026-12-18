use std::{
    collections::VecDeque,
    sync::{Arc, Mutex, MutexGuard},
};

/// Stream audio is asked from LiveKit as 48 kHz stereo: RTMP and presentation streams carry
/// music, which a mono downmix flattens.
pub const STREAM_SAMPLE_RATE: u32 = 48_000;
pub const STREAM_CHANNELS: u32 = 2;

const fn ms(milliseconds: usize) -> usize {
    STREAM_SAMPLE_RATE as usize * milliseconds / 1000
}

/// How much audio the output holds: low enough to stay in step with the picture (shown as it
/// arrives), high enough to ride over a main-thread hitch.
pub const OUTPUT_TARGET_FRAMES: usize = ms(100);
/// A starved output restarts only with this much audio, else it would starve again at once.
const RESTART_FRAMES: usize = ms(60);
/// Audio waiting beyond this is dropped, oldest first: after a hitch the stream catches up
/// instead of playing late from then on.
const MAX_BACKLOG_FRAMES: usize = ms(150);
/// The most a ring holds when nobody reads it.
const MAX_FRAMES: usize = ms(1000);

/// The decoded audio of one stream track, from its decode task to the main thread.
#[derive(Clone, Default)]
pub struct AudioRing(Arc<Mutex<Ring>>);

#[derive(Default)]
struct Ring {
    frames: VecDeque<[f32; 2]>,
    stats: AudioStats,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct AudioStats {
    pub pushed: u64,
    pub dropped: u64,
    pub pulled: u64,
}

impl AudioRing {
    fn lock(&self) -> MutexGuard<'_, Ring> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Appends interleaved i16 samples of `channels` channels (1 or 2).
    pub fn push(&self, samples: &[i16], channels: usize) {
        let channels = channels.max(1);
        let to_f32 = |sample: i16| sample as f32 / 32768.0;
        let mut ring = self.lock();
        for frame in samples.chunks_exact(channels) {
            let left = to_f32(frame[0]);
            let right = frame.get(1).copied().map_or(left, to_f32);
            ring.frames.push_back([left, right]);
        }
        ring.stats.pushed += (samples.len() / channels) as u64;
        let excess = ring.frames.len().saturating_sub(MAX_FRAMES);
        if excess > 0 {
            ring.frames.drain(..excess);
            ring.stats.dropped += excess as u64;
        }
    }

    /// The frames to hand to an output that holds `queued` frames, filling it up to
    /// `OUTPUT_TARGET_FRAMES`.
    pub fn pull(&self, queued: usize) -> Vec<[f32; 2]> {
        let mut ring = self.lock();
        let excess = ring.frames.len().saturating_sub(MAX_BACKLOG_FRAMES);
        if excess > 0 {
            ring.frames.drain(..excess);
            ring.stats.dropped += excess as u64;
        }
        if queued == 0 && ring.frames.len() < RESTART_FRAMES {
            return Vec::new();
        }
        let wanted = OUTPUT_TARGET_FRAMES
            .saturating_sub(queued)
            .min(ring.frames.len());
        ring.stats.pulled += wanted as u64;
        ring.frames.drain(..wanted).collect()
    }

    pub fn stats(&self) -> AudioStats {
        self.lock().stats
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn push_ms(ring: &AudioRing, milliseconds: usize) {
        ring.push(&vec![1000; ms(milliseconds) * 2], 2);
    }

    #[test]
    fn mono_is_played_on_both_channels() {
        let ring = AudioRing::default();
        ring.push(&[16384; ms(60)], 1);
        let frames = ring.pull(0);
        assert_eq!(frames[0], [0.5, 0.5]);
    }

    #[test]
    fn stereo_keeps_its_channels() {
        let ring = AudioRing::default();
        let samples: Vec<i16> = (0..ms(60)).flat_map(|_| [16384, -16384]).collect();
        ring.push(&samples, 2);
        assert_eq!(ring.pull(0)[0], [0.5, -0.5]);
    }

    #[test]
    fn a_starved_output_waits_for_enough_audio() {
        let ring = AudioRing::default();
        push_ms(&ring, 20);
        assert!(ring.pull(0).is_empty());
        push_ms(&ring, 50);
        assert_eq!(ring.pull(0).len(), ms(70));
    }

    #[test]
    fn the_output_is_filled_up_to_the_target_only() {
        let ring = AudioRing::default();
        push_ms(&ring, 140);
        assert_eq!(ring.pull(ms(80)).len(), ms(20));
        assert_eq!(ring.pull(OUTPUT_TARGET_FRAMES).len(), 0);
    }

    #[test]
    fn a_backlog_is_dropped_oldest_first() {
        let ring = AudioRing::default();
        ring.push(&vec![0; ms(400) * 2], 2);
        push_ms(&ring, 100);
        let frames = ring.pull(0);
        assert_eq!(frames.len(), OUTPUT_TARGET_FRAMES);
        // What survives is the newest audio, and the newest 100 ms are the non-zero samples.
        assert!(frames.iter().any(|frame| frame[0] > 0.0));
        assert_eq!(ring.stats().dropped as usize, ms(350));
    }

    #[test]
    fn an_unread_ring_is_bounded() {
        let ring = AudioRing::default();
        push_ms(&ring, 3000);
        assert_eq!(ring.lock().frames.len(), MAX_FRAMES);
    }
}
