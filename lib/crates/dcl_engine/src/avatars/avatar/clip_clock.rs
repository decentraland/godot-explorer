//! Where a clip that a scene plays on a player is, for the local player and for the others.

use super::scene_clip::{time_in_clip, SceneClipStatus};
use crate::dcl::components::proto_components::sdk::components::{
    AvatarAnimationState, MovementAnimation,
};

/// Fade (s) into a clip that names none, as in dcl-one's explorer.
const DEFAULT_TRANSITION: f32 = 0.2;
/// A longer fade (s) is a mistake of the scene.
const MAX_TRANSITION: f32 = 60.0;

/// Playback of the scene's clip: the avatar shows it, and the scene that plays it on the local player
/// reads it back as `active_animation_state`.
#[derive(Default)]
pub struct AnimationClock {
    pub animation: Option<MovementAnimation>,
    /// Changes with every start.
    pub play: u32,
    pub time: f32,
    loops: u32,
    /// An emote covers the clip.
    held: bool,
}

impl AnimationClock {
    /// `fresh`: the request arrived in this frame, so its seek counts. `status` and `held` are the
    /// avatar's, as of the previous frame.
    pub fn advance(
        &mut self,
        next: Option<&MovementAnimation>,
        fresh: bool,
        delta: f32,
        status: SceneClipStatus,
        held: bool,
    ) {
        let same_clip = match (&self.animation, next) {
            (Some(now), Some(next)) => now.src == next.src,
            _ => false,
        };
        self.animation = next.cloned();
        let Some(next) = next else {
            return;
        };
        let seek = next.playback_time.filter(|_| fresh);
        let ended_hold = std::mem::replace(&mut self.held, held && same_clip) && !held;
        if !same_clip || ended_hold {
            self.play = self.play.wrapping_add(1);
            self.start_at(seek.unwrap_or(0.0));
            return;
        }
        if let Some(seek) = seek {
            self.start_at(seek);
        }
        let SceneClipStatus::Ready { duration } = status else {
            // A clip that loads waits at its start.
            return;
        };
        if held || duration <= 0.0 {
            return;
        }
        if seek.is_none() {
            self.time += delta * usable_speed(next.speed);
        }
        if next.r#loop {
            self.loops += (self.time / duration).floor().abs() as u32;
        } else if self.time >= duration {
            self.loops = 1;
        }
        self.time = time_in_clip(self.time, duration, next.r#loop);
    }

    fn start_at(&mut self, seek: f32) {
        self.time = if seek.is_finite() { seek.max(0.0) } else { 0.0 };
        self.loops = 0;
    }

    /// What plays; None while the clip does not.
    pub fn state(&self, status: SceneClipStatus) -> Option<AvatarAnimationState> {
        let SceneClipStatus::Ready { duration } = status else {
            return None;
        };
        self.animation
            .as_ref()
            .map(|animation| AvatarAnimationState {
                src: animation.src.clone(),
                r#loop: animation.r#loop,
                speed: usable_speed(animation.speed),
                idle: animation.idle,
                playback_time: self.time.min(duration),
                duration,
                loop_count: self.loops,
            })
    }
}

pub fn usable_speed(speed: f32) -> f32 {
    if speed.is_finite() {
        speed
    } else {
        1.0
    }
}

pub fn usable_transition(seconds: Option<f32>) -> f32 {
    match seconds {
        Some(seconds) if (0.0..=MAX_TRANSITION).contains(&seconds) => seconds,
        Some(seconds) if seconds < 0.0 => 0.0,
        _ => DEFAULT_TRANSITION,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECOND: SceneClipStatus = SceneClipStatus::Ready { duration: 1.0 };

    /// Plays at twice the speed.
    fn clip(src: &str, looped: bool) -> MovementAnimation {
        MovementAnimation {
            src: src.to_string(),
            r#loop: looped,
            speed: 2.0,
            ..Default::default()
        }
    }

    #[test]
    fn a_looping_clip_wraps_and_counts() {
        let mut clock = AnimationClock::default();
        let jog = clip("Jog.glb", true);
        for _ in 0..7 {
            clock.advance(Some(&jog), true, 0.1, SECOND, false);
        }
        let state = clock.state(SECOND).unwrap();
        assert!((state.playback_time - 0.2).abs() < 1e-4);
        assert_eq!(state.loop_count, 1);
        assert_eq!(state.duration, 1.0);
    }

    #[test]
    fn a_looping_clip_plays_backwards() {
        let mut clock = AnimationClock::default();
        let back = MovementAnimation {
            speed: -1.0,
            ..clip("Walk.glb", true)
        };
        for _ in 0..4 {
            clock.advance(Some(&back), true, 0.1, SECOND, false);
        }
        assert!((clock.time - 0.7).abs() < 1e-4);
        assert_eq!(clock.loops, 1);
    }

    #[test]
    fn a_clip_that_does_not_loop_stays_at_its_end() {
        let mut clock = AnimationClock::default();
        let land = clip("Jump_End.glb", false);
        let half = SceneClipStatus::Ready { duration: 0.5 };
        for _ in 0..20 {
            clock.advance(Some(&land), true, 0.1, half, false);
        }
        let state = clock.state(half).unwrap();
        assert_eq!(state.playback_time, 0.5);
        assert_eq!(state.loop_count, 1);
    }

    #[test]
    fn a_seek_counts_once_per_request() {
        let mut clock = AnimationClock::default();
        let seek = MovementAnimation {
            playback_time: Some(0.4),
            ..clip("Run.glb", true)
        };
        clock.advance(Some(&seek), true, 0.1, SECOND, false);
        assert_eq!(clock.time, 0.4);
        // the scene missed a frame: the same request goes on playing
        clock.advance(Some(&seek), false, 0.1, SECOND, false);
        assert!((clock.time - 0.6).abs() < 1e-6);
        clock.advance(Some(&seek), true, 0.1, SECOND, false);
        assert_eq!(clock.time, 0.4);
        clock.advance(None, true, 0.1, SECOND, false);
        assert_eq!(clock.state(SECOND), None);
    }

    #[test]
    fn a_clip_waits_at_its_start_until_it_loads() {
        let mut clock = AnimationClock::default();
        let run = MovementAnimation {
            playback_time: Some(0.4),
            ..clip("Run.glb", true)
        };
        clock.advance(Some(&run), true, 0.1, SceneClipStatus::None, false);
        for _ in 0..5 {
            clock.advance(Some(&run), false, 0.1, SceneClipStatus::Loading, false);
        }
        assert_eq!(clock.state(SceneClipStatus::Loading), None);
        assert_eq!(clock.time, 0.4);
        clock.advance(Some(&run), false, 0.1, SECOND, false);
        assert!((clock.time - 0.6).abs() < 1e-6);
    }

    #[test]
    fn a_clip_starts_over_after_a_gap_or_an_emote() {
        let mut clock = AnimationClock::default();
        let walk = clip("Walk.glb", true);
        clock.advance(Some(&walk), true, 0.1, SECOND, false);
        let first = clock.play;
        clock.advance(Some(&walk), true, 0.1, SECOND, false);
        assert_eq!(clock.play, first);

        clock.advance(None, true, 0.1, SECOND, false);
        clock.advance(Some(&walk), true, 0.1, SECOND, false);
        assert_eq!((clock.play, clock.time), (first + 1, 0.0));

        clock.advance(Some(&walk), true, 0.1, SECOND, false);
        for _ in 0..3 {
            clock.advance(Some(&walk), true, 0.1, SECOND, true);
        }
        assert!((clock.time - 0.2).abs() < 1e-6);
        clock.advance(Some(&walk), true, 0.1, SECOND, false);
        assert_eq!((clock.play, clock.time), (first + 2, 0.0));
    }

    #[test]
    fn numbers_that_make_no_sense_are_replaced() {
        assert_eq!(usable_speed(f32::NAN), 1.0);
        assert_eq!(usable_speed(-2.0), -2.0);
        assert_eq!(usable_transition(None), DEFAULT_TRANSITION);
        assert_eq!(usable_transition(Some(f32::INFINITY)), DEFAULT_TRANSITION);
        assert_eq!(usable_transition(Some(-1.0)), 0.0);
        assert_eq!(usable_transition(Some(0.0)), 0.0);
        let mut clock = AnimationClock::default();
        let seek = MovementAnimation {
            playback_time: Some(f32::NAN),
            ..clip("Run.glb", true)
        };
        clock.advance(Some(&seek), true, 0.1, SECOND, false);
        assert_eq!(clock.time, 0.0);
    }
}
