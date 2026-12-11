use std::time::Instant;

use crate::dcl::components::{
    proto_components::sdk::components::{
        pb_tween::Mode, EasingFunction, PbTween, PbTweenSequence, TweenLoop,
    },
    transform_and_parent::DclTransformAndParent,
};
use crate::scene_runner::scene::TextureAnimation;

use super::tween::{apply_texture_move, get_ease_fn, interpolate, ResolvedMoveRotateScale};

/// A `TweenSequence` played natively, as the desktop client does: the entity's `Tween` followed by
/// every step of the sequence, once, or forever with `TL_RESTART` (from the first step again) or
/// `TL_YOYO` (the whole chain forward, then backward).
pub struct TweenSequence {
    steps: Vec<Step>,
    durations: Vec<f32>,
    has_texture_steps: bool,
    loop_type: Option<TweenLoop>,
    start_time: Instant,
    /// The slot drawn last frame; `None` before the first frame.
    last_slot: Option<u64>,
    finished: bool,
    /// How far into the whole chain the last frame was, 0 to 1, for `TweenState.currentTime`.
    progress: f32,
    paused_at: Option<Instant>,
    /// What the sequence was built from; its `playing` is not compared, so pausing or resuming does
    /// not rebuild it.
    source: (PbTween, PbTweenSequence),
}

struct Step {
    mode: Mode,
    ease_fn: fn(f32) -> f32,
    duration_ms: f32,
    resolved_move_rotate_scale: Option<ResolvedMoveRotateScale>,
}

/// What one frame of a sequence changes on its entity.
pub struct SequenceFrame {
    pub transform: Option<DclTransformAndParent>,
    pub texture: Option<TextureAnimation>,
}

/// Where the timeline stands: `slot` counts the steps played since the start, so a later slot is
/// always later in time; `step` is the index of the step in it.
#[derive(Debug, PartialEq)]
struct Position {
    slot: u64,
    step: usize,
    progress: f32,
    /// How far into the whole chain, 0 to 1, in the direction it is played.
    chain_progress: f32,
    forward: bool,
    finished: bool,
}

/// At most this many passes over the steps are replayed after a long frame: one is enough for every
/// step to leave its end value, the rest would only repeat it.
const MAX_REPLAYED_PASSES: u64 = 1;

fn locate(durations: &[f32], loop_type: Option<TweenLoop>, elapsed_ms: f64) -> Position {
    let n = durations.len();
    let total: f32 = durations.iter().sum();
    let (pass, mut t, finished) = match loop_type {
        _ if total <= 0.0 => (0, total, loop_type.is_none()),
        None if elapsed_ms >= total as f64 => (0, total, true),
        None => (0, elapsed_ms as f32, false),
        Some(_) => {
            let pass = (elapsed_ms / total as f64).floor();
            let t = (elapsed_ms - pass * total as f64) as f32;
            (pass as u64, t.min(total), false)
        }
    };
    let forward = !(loop_type == Some(TweenLoop::TlYoyo) && pass % 2 == 1);
    if !forward {
        t = total - t;
    }

    let mut start = 0.0;
    let mut step = n - 1;
    for (i, duration) in durations.iter().enumerate() {
        let end = start + duration;
        let inside = if forward { t < end } else { t <= end };
        if inside {
            step = i;
            break;
        }
        start = end;
    }
    let start: f32 = durations[..step].iter().sum();
    let progress = if durations[step] > 0.0 {
        ((t - start) / durations[step]).clamp(0.0, 1.0)
    } else if forward {
        1.0
    } else {
        0.0
    };
    let slot_in_pass = if forward { step } else { n - 1 - step };
    let chain_progress = if total > 0.0 { t / total } else { 1.0 };
    Position {
        slot: pass.saturating_mul(n as u64) + slot_in_pass as u64,
        step,
        progress,
        chain_progress,
        forward,
        finished,
    }
}

impl TweenSequence {
    pub fn new(first: &PbTween, sequence: &PbTweenSequence, now: Instant) -> Self {
        // Continuous modes have no end, so they cannot be a step (the desktop client skips them too).
        let steps = std::iter::once(first)
            .chain(sequence.sequence.iter())
            .filter_map(|tween| {
                let mode = tween.mode.clone()?;
                matches!(
                    mode,
                    Mode::Move(_)
                        | Mode::Rotate(_)
                        | Mode::Scale(_)
                        | Mode::MoveRotateScale(_)
                        | Mode::TextureMove(_)
                )
                .then(|| Step {
                    mode,
                    ease_fn: get_ease_fn(
                        EasingFunction::from_i32(tween.easing_function)
                            .unwrap_or(EasingFunction::EfLinear),
                    ),
                    duration_ms: tween.duration.max(0.0),
                    resolved_move_rotate_scale: None,
                })
            })
            .collect::<Vec<_>>();
        Self {
            durations: steps.iter().map(|s| s.duration_ms).collect(),
            has_texture_steps: steps.iter().any(|s| matches!(s.mode, Mode::TextureMove(_))),
            steps,
            loop_type: sequence.r#loop.and_then(TweenLoop::from_i32),
            start_time: now,
            last_slot: None,
            finished: false,
            progress: 0.0,
            paused_at: (first.playing == Some(false)).then_some(now),
            source: (first.clone(), sequence.clone()),
        }
    }

    /// Whether `first` and `sequence` are what this sequence was built from, `playing` aside.
    pub fn is_built_from(&self, first: &PbTween, sequence: &PbTweenSequence) -> bool {
        let (built_first, built_sequence) = &self.source;
        built_first.mode == first.mode
            && built_first.duration == first.duration
            && built_first.easing_function == first.easing_function
            && built_first.current_time == first.current_time
            && built_sequence == sequence
    }

    /// No step can be played: the `Tween` and every step are continuous or have no mode.
    pub fn is_empty(&self) -> bool {
        self.steps.is_empty()
    }

    pub fn has_texture_steps(&self) -> bool {
        self.has_texture_steps
    }

    pub fn is_paused(&self) -> bool {
        self.paused_at.is_some()
    }

    pub fn is_finished(&self) -> bool {
        self.finished
    }

    pub fn progress(&self) -> f32 {
        self.progress
    }

    /// Pauses (`playing: false`) or resumes the sequence where it stopped. True while paused.
    pub fn set_playing(&mut self, playing: Option<bool>, now: Instant) -> bool {
        match (playing == Some(false), self.paused_at) {
            (true, None) => self.paused_at = Some(now),
            (false, Some(paused_at)) => {
                self.start_time += now - paused_at;
                self.paused_at = None;
            }
            _ => {}
        }
        self.paused_at.is_some()
    }

    /// Advances the sequence to `now` from the entity's current transform and, when a step is a
    /// `TextureMove`, its UV animation. Call it only while not paused, finished or empty.
    pub fn update(
        &mut self,
        now: Instant,
        mut transform: DclTransformAndParent,
        mut texture: Option<TextureAnimation>,
    ) -> SequenceFrame {
        let elapsed_ms = now.duration_since(self.start_time).as_secs_f64() * 1000.0;
        let position = locate(&self.durations, self.loop_type, elapsed_ms);

        let n = self.steps.len() as u64;
        let mut from = self.last_slot.unwrap_or(0);
        if position.slot.saturating_sub(from) > n * MAX_REPLAYED_PASSES {
            from = position.slot - n * MAX_REPLAYED_PASSES;
        }

        let mut moved = false;
        let mut textured = false;
        // Steps passed since the last frame end where they end, so a short step skipped over in one
        // frame still leaves its value for the next ones.
        for slot in from..position.slot {
            let (step, forward) = self.slot_step(slot);
            let entering = Some(slot) != self.last_slot;
            let progress = if forward { 1.0 } else { 0.0 };
            let (m, t) = self.apply(
                step,
                forward,
                entering,
                progress,
                &mut transform,
                &mut texture,
            );
            moved |= m;
            textured |= t;
        }
        let entering = Some(position.slot) != self.last_slot;
        let (m, t) = self.apply(
            position.step,
            position.forward,
            entering,
            position.progress,
            &mut transform,
            &mut texture,
        );
        moved |= m;
        textured |= t;

        self.last_slot = Some(position.slot);
        self.finished = position.finished;
        self.progress = position.chain_progress;
        SequenceFrame {
            transform: moved.then_some(transform),
            texture: texture.filter(|_| textured),
        }
    }

    fn slot_step(&self, slot: u64) -> (usize, bool) {
        let n = self.steps.len() as u64;
        let pass = slot / n;
        let forward = !(self.loop_type == Some(TweenLoop::TlYoyo) && pass % 2 == 1);
        let in_pass = (slot % n) as usize;
        let step = if forward {
            in_pass
        } else {
            self.steps.len() - 1 - in_pass
        };
        (step, forward)
    }

    fn apply(
        &mut self,
        index: usize,
        forward: bool,
        entering: bool,
        progress: f32,
        transform: &mut DclTransformAndParent,
        texture: &mut Option<TextureAnimation>,
    ) -> (bool, bool) {
        let step = &mut self.steps[index];
        // A `MoveRotateScale` takes omitted endpoints from the transform when its step starts going
        // forward; going back (yoyo) it replays the same endpoints.
        if forward && entering {
            step.resolved_move_rotate_scale = None;
        }
        let ease_value = (step.ease_fn)(progress);
        if let Mode::TextureMove(data) = &step.mode {
            let Some(texture) = texture else {
                return (false, false);
            };
            apply_texture_move(texture, data, ease_value);
            return (false, true);
        }
        match interpolate(
            &step.mode,
            ease_value,
            transform.clone(),
            &mut step.resolved_move_rotate_scale,
        ) {
            Some(new_transform) => {
                *transform = new_transform;
                (true, false)
            }
            None => (false, false),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn at(
        durations: &[f32],
        loop_type: Option<TweenLoop>,
        ms: f32,
    ) -> (u64, usize, f32, bool, bool) {
        let p = locate(durations, loop_type, ms as f64);
        (p.slot, p.step, p.progress, p.forward, p.finished)
    }

    #[test]
    fn plays_the_steps_in_order_once() {
        let d = [100.0, 200.0];
        assert_eq!(at(&d, None, 50.0), (0, 0, 0.5, true, false));
        assert_eq!(at(&d, None, 200.0), (1, 1, 0.5, true, false));
        assert_eq!(at(&d, None, 300.0), (1, 1, 1.0, true, true));
        assert_eq!(at(&d, None, 5000.0), (1, 1, 1.0, true, true));
    }

    #[test]
    fn restart_begins_again_at_the_first_step() {
        let d = [100.0, 200.0];
        assert_eq!(
            at(&d, Some(TweenLoop::TlRestart), 350.0),
            (2, 0, 0.5, true, false)
        );
        assert_eq!(
            at(&d, Some(TweenLoop::TlRestart), 500.0),
            (3, 1, 0.5, true, false)
        );
    }

    #[test]
    fn yoyo_plays_the_whole_chain_backward_then_forward() {
        let d = [100.0, 200.0];
        // Backward: the last step first, its progress going down.
        assert_eq!(
            at(&d, Some(TweenLoop::TlYoyo), 350.0),
            (2, 1, 0.75, false, false)
        );
        assert_eq!(
            at(&d, Some(TweenLoop::TlYoyo), 550.0),
            (3, 0, 0.5, false, false)
        );
        // Forward again.
        assert_eq!(
            at(&d, Some(TweenLoop::TlYoyo), 650.0),
            (4, 0, 0.5, true, false)
        );
    }

    #[test]
    fn pausing_keeps_the_place_and_does_not_rebuild() {
        let first = PbTween {
            duration: 100.0,
            ..Default::default()
        };
        let sequence = PbTweenSequence::default();
        let start = Instant::now();
        let mut built = TweenSequence::new(&first, &sequence, start);
        let paused = PbTween {
            playing: Some(false),
            ..first.clone()
        };
        assert!(built.is_built_from(&paused, &sequence));
        assert!(built.set_playing(Some(false), start + Duration::from_millis(30)));
        assert!(!built.set_playing(Some(true), start + Duration::from_millis(530)));
        assert_eq!(built.start_time, start + Duration::from_millis(500));
        let longer = PbTween {
            duration: 200.0,
            ..first
        };
        assert!(!built.is_built_from(&longer, &sequence));
    }

    #[test]
    fn a_zero_duration_sequence_completes_at_once() {
        assert_eq!(at(&[0.0], None, 0.0), (0, 0, 1.0, true, true));
        assert!(!locate(&[0.0], Some(TweenLoop::TlRestart), 10.0).finished);
    }

    #[test]
    fn a_loop_keeps_its_place_after_hours() {
        let p = locate(
            &[100.0, 200.0],
            Some(TweenLoop::TlRestart),
            36_000_000.0 + 350.0,
        );
        assert_eq!((p.step, p.progress), (0, 0.5));
        assert!((p.chain_progress - 50.0 / 300.0).abs() < 1e-6);
    }
}
