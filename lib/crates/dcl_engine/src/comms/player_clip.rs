//! The clip that a scene plays on a player (`AvatarMovement.animation`), as the players tell it to
//! each other. Files go by their hashes: the scene may run on one of the two sides only.

/// Speeds closer than this share of each other count as the same.
const SPEED_STEP: f32 = 0.03;
/// Leans (degrees) closer than this count as the same: the step that the wire has.
const TILT_STEP: f32 = 0.7;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct PlayerClip {
    /// Entity id of the scene the file is from.
    pub scene: String,
    /// Content hash of the clip.
    pub hash: String,
    pub speed: f32,
    /// Fade (s) into the clip.
    pub transition: f32,
    pub looping: bool,
    pub idle: bool,
    /// Render-only lean of the avatar, degrees.
    pub tilt_pitch: f32,
    pub tilt_roll: f32,
}

impl PlayerClip {
    pub fn is_same_file(&self, other: &Self) -> bool {
        self.scene == other.scene && self.hash == other.hash
    }

    /// Whether the others would see no difference between the two.
    pub fn looks_like(&self, other: &Self) -> bool {
        self.is_same_file(other)
            && (self.speed - other.speed).abs() <= SPEED_STEP * other.speed.abs().max(1.0)
            && self.transition == other.transition
            && self.looping == other.looping
            && self.idle == other.idle
            && (self.tilt_pitch - other.tilt_pitch).abs() < TILT_STEP
            && (self.tilt_roll - other.tilt_roll).abs() < TILT_STEP
    }

    /// A scene served from a developer's machine names its files by their paths there, which are
    /// not for other players to read, or to load.
    pub fn is_local_file(&self) -> bool {
        self.scene.starts_with("b64-")
    }
}

/// What a scene plays on a player from one moment on.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct PlayerClipChange {
    /// None: no scene plays a clip.
    pub clip: Option<PlayerClip>,
    /// A jump to this second of the clip.
    pub seek: Option<f32>,
    /// Content hashes, in the clip's scene, of the sounds to play once.
    pub sounds: Vec<String>,
    /// Seconds since it happened.
    pub age: f32,
}

impl PlayerClipChange {
    /// Both changes at once: the newer clip, with the sounds of the two.
    pub fn then(mut self, newer: Self) -> Self {
        let same = match (&self.clip, &newer.clip) {
            (Some(clip), Some(newer)) => clip.is_same_file(newer),
            _ => false,
        };
        self.seek = newer.seek.or(self.seek.filter(|_| same));
        if newer.clip.is_none() {
            self.sounds.clear();
        } else {
            self.sounds.extend(newer.sounds);
        }
        self.clip = newer.clip;
        self.age = newer.age;
        self
    }
}

/// What the local player's clip has to tell the others since the last send.
#[derive(Default)]
pub struct ClipOutbox {
    /// Changes when the clip starts over.
    play: u32,
    /// The sounds the scene asked for last: the same list again is the same request.
    asked: Vec<String>,
    next: PlayerClipChange,
    sent: Option<PlayerClip>,
}

impl ClipOutbox {
    /// The clip as of this frame. `jumped`: the scene moved it to this second.
    pub fn show(
        &mut self,
        clip: Option<PlayerClip>,
        play: u32,
        jumped: Option<f32>,
        sounds: Vec<String>,
    ) {
        let started = std::mem::replace(&mut self.play, play) != play;
        let clip = clip.filter(|clip| !clip.is_local_file());
        let again = match (&clip, &self.next.clip) {
            (Some(clip), Some(now)) => started && clip.is_same_file(now),
            _ => false,
        };
        let news = if self.asked == sounds {
            Vec::new()
        } else {
            self.asked = sounds.clone();
            sounds
        };
        self.next = std::mem::take(&mut self.next).then(PlayerClipChange {
            clip,
            seek: jumped.or(again.then_some(0.0)),
            sounds: news,
            age: 0.0,
        });
    }

    /// Whether the others would notice what has changed.
    pub fn has_news(&self) -> bool {
        let same = match (&self.next.clip, &self.sent) {
            (Some(now), Some(sent)) => now.looks_like(sent),
            (now, sent) => now.is_none() && sent.is_none(),
        };
        !same || self.next.seek.is_some() || !self.next.sounds.is_empty()
    }

    pub fn take(&mut self) -> PlayerClipChange {
        self.sent = self.next.clip.clone();
        let next = PlayerClipChange {
            clip: self.next.clip.clone(),
            ..Default::default()
        };
        std::mem::replace(&mut self.next, next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(hash: &str, seek: Option<f32>, sound: &str) -> PlayerClipChange {
        PlayerClipChange {
            clip: Some(PlayerClip {
                scene: "scene".into(),
                hash: hash.into(),
                speed: 1.0,
                ..Default::default()
            }),
            seek,
            sounds: vec![sound.into()],
            age: 0.0,
        }
    }

    #[test]
    fn two_changes_at_once_keep_the_sounds_and_the_newer_clip() {
        let both = change("jump", Some(0.5), "whoosh").then(change("land", None, "thud"));
        assert_eq!(both, {
            let mut land = change("land", None, "whoosh");
            land.sounds.push("thud".into());
            land
        });
        let same = change("run", Some(0.5), "a").then(change("run", None, "b"));
        assert_eq!(same.seek, Some(0.5));
        let ended = change("run", None, "a").then(PlayerClipChange::default());
        assert_eq!(ended, PlayerClipChange::default());
    }

    #[test]
    fn the_outbox_has_news_once_per_change() {
        let run = change("run", None, "").clip;
        let step = || vec!["step".to_string()];
        let mut outbox = ClipOutbox::default();
        assert!(!outbox.has_news());
        outbox.show(run.clone(), 1, None, step());
        outbox.show(run.clone(), 1, None, step());
        assert!(outbox.has_news());
        let sent = outbox.take();
        assert_eq!((sent.clip.clone(), sent.sounds), (run.clone(), step()));
        assert_eq!(sent.seek, None);

        outbox.show(run.clone(), 1, None, step());
        assert!(!outbox.has_news());
        assert_eq!(outbox.take().clip, run);
        // the scene lets go of the sound and asks for it again
        outbox.show(run.clone(), 1, None, Vec::new());
        assert!(!outbox.has_news());
        outbox.show(run.clone(), 1, None, step());
        assert_eq!(outbox.take().sounds, step());

        outbox.show(None, 1, None, Vec::new());
        assert!(outbox.has_news());
        assert_eq!(outbox.take(), PlayerClipChange::default());
        assert!(!outbox.has_news());
    }

    #[test]
    fn the_same_clip_from_the_start_is_a_jump_to_its_start() {
        let jump = change("jump", None, "").clip;
        let mut outbox = ClipOutbox::default();
        outbox.show(jump.clone(), 1, None, Vec::new());
        outbox.take();
        outbox.show(jump.clone(), 2, None, Vec::new());
        assert_eq!(outbox.take().seek, Some(0.0));
        outbox.show(jump, 3, Some(0.4), Vec::new());
        assert_eq!(outbox.take().seek, Some(0.4));
    }

    #[test]
    fn files_of_a_developers_machine_stay_there() {
        let mut clip = change("run", None, "").clip.unwrap();
        clip.scene = "b64-L2hvbWU=".into();
        let mut outbox = ClipOutbox::default();
        outbox.show(Some(clip), 1, None, vec!["step".into()]);
        assert_eq!(outbox.take(), PlayerClipChange::default());
    }

    #[test]
    fn a_difference_nobody_sees_is_no_difference() {
        let clip = change("run", None, "").clip.unwrap();
        let with = |edit: fn(&mut PlayerClip)| {
            let mut other = clip.clone();
            edit(&mut other);
            clip.looks_like(&other)
        };
        assert!(with(|c| c.speed = 1.02));
        assert!(!with(|c| c.speed = 1.1));
        assert!(with(|c| c.tilt_roll = 0.3));
        assert!(!with(|c| c.tilt_roll = 2.0));
        assert!(!with(|c| c.idle = true));
        assert!(!with(|c| c.hash = "walk".into()));
    }
}
