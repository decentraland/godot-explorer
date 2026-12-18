use std::sync::{Arc, Mutex, MutexGuard};

/// A decoded video frame as RGBA8, `width * height * 4` bytes.
#[derive(Clone)]
pub struct RgbaFrame {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

/// The newest frame of one video track, from its decode task to the main thread. A frame the main
/// thread did not take yet is replaced, never queued: a busy main thread skips frames instead of
/// falling behind and piling them up. Buffers go back and forth instead of being allocated per
/// frame.
#[derive(Clone, Default)]
pub struct FrameSlot(Arc<Mutex<Slot>>);

#[derive(Default)]
struct Slot {
    latest: Option<RgbaFrame>,
    spare: Vec<Vec<u8>>,
    stats: FrameStats,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct FrameStats {
    /// Frames written by the decode task.
    pub published: u64,
    /// Frames replaced before the main thread took them.
    pub replaced: u64,
    pub taken: u64,
}

/// Two buffers in flight (one being written, one being shown) plus one waiting.
const MAX_SPARE_BUFFERS: usize = 2;

impl FrameSlot {
    fn lock(&self) -> MutexGuard<'_, Slot> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// A buffer of `len` bytes to convert the next frame into. Its content is overwritten.
    pub fn buffer(&self, len: usize) -> Vec<u8> {
        let mut buffer = self.lock().spare.pop().unwrap_or_default();
        if buffer.len() != len {
            buffer.resize(len, 0);
        }
        buffer
    }

    pub fn publish(&self, frame: RgbaFrame) {
        let mut slot = self.lock();
        slot.stats.published += 1;
        if let Some(replaced) = slot.latest.replace(frame) {
            slot.stats.replaced += 1;
            if slot.spare.len() < MAX_SPARE_BUFFERS {
                slot.spare.push(replaced.data);
            }
        }
    }

    pub fn take(&self) -> Option<RgbaFrame> {
        let mut slot = self.lock();
        let frame = slot.latest.take();
        if frame.is_some() {
            slot.stats.taken += 1;
        }
        frame
    }

    /// Hands back the buffer of a frame the main thread is done with.
    pub fn recycle(&self, buffer: Vec<u8>) {
        let mut slot = self.lock();
        if slot.spare.len() < MAX_SPARE_BUFFERS {
            slot.spare.push(buffer);
        }
    }

    pub fn stats(&self) -> FrameStats {
        self.lock().stats
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(slot: &FrameSlot, value: u8) -> RgbaFrame {
        let mut data = slot.buffer(4);
        data.fill(value);
        RgbaFrame {
            width: 1,
            height: 1,
            data,
        }
    }

    #[test]
    fn a_slow_reader_gets_only_the_newest_frame() {
        let slot = FrameSlot::default();
        for value in 1..=5 {
            slot.publish(frame(&slot, value));
        }
        let taken = slot.take().unwrap();
        assert_eq!(taken.data, vec![5; 4]);
        assert!(slot.take().is_none());
        assert_eq!(
            slot.stats(),
            FrameStats {
                published: 5,
                replaced: 4,
                taken: 1
            }
        );
    }

    #[test]
    fn buffers_are_reused() {
        let slot = FrameSlot::default();
        slot.publish(frame(&slot, 1));
        let taken = slot.take().unwrap();
        let pointer = taken.data.as_ptr();
        slot.recycle(taken.data);
        let reused = slot.buffer(4);
        assert_eq!(reused.as_ptr(), pointer);
    }

    #[test]
    fn a_reused_buffer_takes_the_new_size() {
        let slot = FrameSlot::default();
        slot.recycle(vec![0; 4]);
        assert_eq!(slot.buffer(16).len(), 16);
    }

    #[test]
    fn spare_buffers_are_bounded() {
        let slot = FrameSlot::default();
        for _ in 0..10 {
            slot.recycle(vec![0; 4]);
        }
        assert_eq!(slot.lock().spare.len(), MAX_SPARE_BUFFERS);
    }
}
