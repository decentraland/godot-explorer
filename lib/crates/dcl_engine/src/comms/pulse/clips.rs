//! The clip a scene plays on a player, inside the Pulse player state, as in bevy-explorer's
//! `crates/comms/src/pulse/mod.rs`; dcl-one's
//! `docs/adr/2026-12-09-scene-animation-rides-pulse-state.md` has the reasons.
//!
//! A clip and its sounds are files of a scene. On the wire each is a small number: the sender
//! registers a file once under an index of its own, and the server tells the others its own id for
//! it. Registrations and ids go reliably; the states that name them do not, so either can arrive
//! first.

use std::collections::{HashMap, HashSet, VecDeque};
use std::time::{Duration, Instant};

use crate::comms::player_clip::{PlayerClip, PlayerClipChange};
use crate::dcl::components::proto_components::pulse::{
    SceneAnimation, SceneAnimationChange, SceneAnimationFlags, SceneContentKey,
    SceneContentRegistration,
};

/// The bit of the handshake's `protocol_features` that asks for the clips of the others, and with
/// which a server says that it carries them.
pub const FEATURE_SCENE_ANIMATION: u32 = 1 << 5;

/// The longest hash the server takes: it disconnects the sender of a longer or an empty one.
const MAX_HASH_BYTES: usize = 512;
/// Most sounds the server takes with one state.
const MAX_SOUNDS: usize = 8;

fn is_hash(hash: &str) -> bool {
    !hash.is_empty() && hash.len() <= MAX_HASH_BYTES
}

/// The files this connection has registered. Each new one takes the next index; the server holds
/// the latest `CAPACITY`.
struct SentFiles {
    by_file: HashMap<(String, String), u32>,
    last: u32,
    unsent: Vec<SceneContentRegistration>,
    /// Registrations that can go now. The server drops one over its budget (20 a second, 64 at
    /// once), and the states that name it would then keep the wrong clip.
    allowance: f32,
    counted_at: Option<Instant>,
}

impl Default for SentFiles {
    fn default() -> Self {
        Self {
            by_file: HashMap::new(),
            last: 0,
            unsent: Vec::new(),
            allowance: Self::BURST,
            counted_at: None,
        }
    }
}

impl SentFiles {
    const CAPACITY: u32 = 256;
    /// An index this close to the end is replaced: the files that one state registers must not
    /// push out one that it names.
    const RETIRING: u32 = 16;
    const PER_SECOND: f32 = 10.0;
    const BURST: f32 = 16.0;

    /// None for a file that this state cannot name: the server would refuse it, or too many were
    /// registered just now.
    fn index_of(&mut self, scene: &str, hash: &str, now: Instant) -> Option<u32> {
        if !is_hash(scene) || !is_hash(hash) {
            return None;
        }
        let file = (scene.to_owned(), hash.to_owned());
        let held = self
            .by_file
            .get(&file)
            .copied()
            .filter(|index| self.last - index < Self::CAPACITY);
        if held.is_some_and(|index| self.last - index < Self::CAPACITY - Self::RETIRING) {
            return held;
        }
        if !self.spend(now) {
            return held;
        }
        self.last += 1;
        let last = self.last;
        if self.by_file.len() >= 2 * Self::CAPACITY as usize {
            self.by_file
                .retain(|_, index| last - *index < Self::CAPACITY);
        }
        self.unsent.push(SceneContentRegistration {
            index: last,
            scene_hash: file.0.clone(),
            content_hash: file.1.clone(),
        });
        self.by_file.insert(file, last);
        Some(last)
    }

    fn spend(&mut self, now: Instant) -> bool {
        let since = self
            .counted_at
            .replace(now)
            .map_or(0.0, |at| now.duration_since(at).as_secs_f32());
        self.allowance = (self.allowance + since * Self::PER_SECOND).min(Self::BURST);
        if self.allowance < 1.0 {
            return false;
        }
        self.allowance -= 1.0;
        true
    }
}

/// What the local player's states say of its clip on one connection.
#[derive(Default)]
pub struct ClipSender {
    files: SentFiles,
    /// The clip now, with the seek and the sounds that no state has carried yet.
    next: PlayerClipChange,
    /// The clip as the last state named it.
    sent: Option<SceneAnimation>,
}

impl ClipSender {
    pub fn set(&mut self, change: PlayerClipChange) {
        self.next = std::mem::take(&mut self.next).then(change);
        self.next.sounds.truncate(MAX_SOUNDS);
    }

    /// The clip for a state that goes out now, and the registrations to send before it.
    pub fn next(
        &mut self,
        now: Instant,
    ) -> (Option<SceneAnimation>, Vec<SceneContentRegistration>) {
        let seek = self.next.seek.take().filter(|seek| seek.is_finite());
        let sounds = std::mem::take(&mut self.next.sounds);
        let files = &mut self.files;
        let animation = self
            .next
            .clip
            .as_ref()
            .filter(|clip| is_hash(&clip.scene) && is_hash(&clip.hash))
            .and_then(|clip| {
                let Some(index) = files.index_of(&clip.scene, &clip.hash, now) else {
                    // It cannot be named yet: the others keep the last one until it can.
                    return self.sent.clone();
                };
                Some(SceneAnimation {
                    clip: Some(index),
                    playback_time: seek,
                    sounds: sounds
                        .iter()
                        .filter_map(|sound| files.index_of(&clip.scene, sound, now))
                        .collect(),
                    ..playback(clip)
                })
            });
        self.sent = animation.clone().map(only_clip);
        (animation, std::mem::take(&mut files.unsent))
    }

    /// The clip for a state that goes with something else, such as the start of an emote.
    pub fn last(&self) -> Option<SceneAnimation> {
        self.sent.clone()
    }
}

/// How the clip plays. The server reads what a state leaves out as its default: speed 1, no
/// fade, no flags, upright.
fn playback(clip: &PlayerClip) -> SceneAnimation {
    use SceneAnimation as A;
    let mut flags = SceneAnimationFlags::SafNone as u32;
    if clip.looping {
        flags |= SceneAnimationFlags::SafLoop as u32;
    }
    if clip.idle {
        flags |= SceneAnimationFlags::SafIdle as u32;
    }
    let unless = |code: u32, default: u32| (code != default).then_some(code);
    SceneAnimation {
        speed: unless(A::speed_quantized(clip.speed), A::speed_quantized(1.0)),
        transition_seconds: unless(A::transition_seconds_quantized(clip.transition), 0),
        flags: unless(flags, 0),
        tilt_pitch: unless(A::tilt_pitch_quantized(clip.tilt_pitch), 0),
        tilt_roll: unless(A::tilt_roll_quantized(clip.tilt_roll), 0),
        ..Default::default()
    }
}

/// The clip and how it plays, without what happens once.
fn only_clip(animation: SceneAnimation) -> SceneAnimation {
    SceneAnimation {
        playback_time: None,
        seek_count: None,
        sounds: Vec::new(),
        sound_count: None,
        ..animation
    }
}

/// The files the server has named by id.
#[derive(Default)]
struct NamedFiles {
    by_id: HashMap<u32, (String, String)>,
    /// The ids the server counts on this client to hold, oldest first: it sends an older one again
    /// before it uses it.
    told: VecDeque<u32>,
    /// Older ids, held while a player still plays or waits for their file.
    kept: Vec<u32>,
}

impl NamedFiles {
    const MAX_TOLD: usize = 1024;

    fn insert(&mut self, key: SceneContentKey, in_use: impl FnOnce() -> HashSet<u32>) {
        let file = (key.scene_hash, key.content_hash);
        if self.by_id.insert(key.id, file).is_some() {
            self.told.retain(|id| *id != key.id);
            self.kept.retain(|id| *id != key.id);
        }
        self.told.push_back(key.id);
        if self.told.len() <= Self::MAX_TOLD {
            return;
        }
        self.kept.extend(self.told.pop_front());
        let in_use = in_use();
        let by_id = &mut self.by_id;
        self.kept.retain(|id| {
            let keep = in_use.contains(id);
            if !keep {
                by_id.remove(id);
            }
            keep
        });
    }
}

/// One change of a player's clip as the server states it: files by id.
struct WireChange {
    made_at: Instant,
    clip: Option<SceneAnimation>,
    seek: Option<f32>,
    sounds: Vec<u32>,
}

impl WireChange {
    /// None while the name of one of its files has not arrived.
    fn resolve(&self, files: &NamedFiles, now: Instant) -> Option<PlayerClipChange> {
        let age = now.saturating_duration_since(self.made_at).as_secs_f32();
        let Some(clip) = &self.clip else {
            return Some(PlayerClipChange {
                age,
                ..Default::default()
            });
        };
        let (scene, hash) = files.by_id.get(&clip.clip?)?;
        let sounds = self
            .sounds
            .iter()
            .map(|id| files.by_id.get(id).map(|(_, sound)| sound.clone()))
            .collect::<Option<Vec<_>>>()?;
        let flags = clip.flags.unwrap_or(0);
        Some(PlayerClipChange {
            clip: Some(PlayerClip {
                scene: scene.clone(),
                hash: hash.clone(),
                speed: clip.speed_dequantized().unwrap_or(1.0),
                transition: clip.transition_seconds_dequantized().unwrap_or(0.0),
                looping: flags & SceneAnimationFlags::SafLoop as u32 != 0,
                idle: flags & SceneAnimationFlags::SafIdle as u32 != 0,
                tilt_pitch: clip.tilt_pitch_dequantized().unwrap_or(0.0),
                tilt_roll: clip.tilt_roll_dequantized().unwrap_or(0.0),
            }),
            seek: self.seek,
            sounds,
            age,
        })
    }
}

/// One player's clip, as the server last stated it, and its changes that wait for a file's name.
#[derive(Default)]
struct SubjectClip {
    clip: Option<SceneAnimation>,
    waiting: Vec<WireChange>,
}

impl SubjectClip {
    const MAX_WAITING: usize = 32;

    /// The changes that can go out, oldest first. Each states the whole clip, so one that can go
    /// out replaces those before it that still wait.
    fn take_ready(&mut self, files: &NamedFiles, now: Instant) -> Vec<PlayerClipChange> {
        let waiting = std::mem::take(&mut self.waiting);
        let resolved: Vec<_> = waiting
            .iter()
            .map(|change| change.resolve(files, now))
            .collect();
        let last_ready = resolved.iter().rposition(Option::is_some);
        let mut ready = Vec::new();
        for (at, (change, resolved)) in waiting.into_iter().zip(resolved).enumerate() {
            match resolved {
                Some(change) => ready.push(change),
                None if last_ready.is_some_and(|last| at < last) => {}
                None => self.waiting.push(change),
            }
        }
        let excess = self.waiting.len().saturating_sub(Self::MAX_WAITING);
        self.waiting.drain(..excess);
        ready
    }

    fn ids(&self) -> impl Iterator<Item = u32> + '_ {
        let waiting = self.waiting.iter().flat_map(|change| {
            let clip = change.clip.as_ref().and_then(|clip| clip.clip);
            clip.into_iter().chain(change.sounds.iter().copied())
        });
        let playing = self.clip.as_ref().and_then(|clip| clip.clip);
        playing.into_iter().chain(waiting)
    }
}

/// The clips of the players around, by the subject id of the server.
#[derive(Default)]
pub struct ClipReceiver {
    files: NamedFiles,
    subjects: HashMap<u32, SubjectClip>,
}

impl ClipReceiver {
    /// The oldest a change is taken to be.
    const MAX_AGE: Duration = Duration::from_secs(60);

    /// A player came into view. Its clip is stated whole, also when there is none: the avatar can
    /// be one that another room kept.
    pub fn joined(
        &mut self,
        subject: u32,
        clip: Option<SceneAnimation>,
        now: Instant,
    ) -> Vec<PlayerClipChange> {
        self.subjects.insert(subject, SubjectClip::default());
        self.changed_whole(subject, clip.map(only_clip), now)
    }

    pub fn left(&mut self, subject: u32) {
        self.subjects.remove(&subject);
    }

    /// A whole state is news only when it names another clip. Its seek and sounds never are: the
    /// ones that no delta brought are late.
    pub fn full(
        &mut self,
        subject: u32,
        clip: Option<SceneAnimation>,
        now: Instant,
    ) -> Vec<PlayerClipChange> {
        let clip = clip.map(only_clip);
        match self.subjects.get(&subject) {
            Some(held) if held.clip != clip => self.changed_whole(subject, clip, now),
            _ => Vec::new(),
        }
    }

    fn changed_whole(
        &mut self,
        subject: u32,
        clip: Option<SceneAnimation>,
        now: Instant,
    ) -> Vec<PlayerClipChange> {
        let Some(held) = self.subjects.get_mut(&subject) else {
            return Vec::new();
        };
        held.clip = clip.clone();
        held.waiting.push(WireChange {
            made_at: now,
            clip,
            seek: None,
            sounds: Vec::new(),
        });
        held.take_ready(&self.files, now)
    }

    /// The changes since the state that the delta starts from, oldest first. Where the player was
    /// at each is left out: Godot draws straight from one state to the next.
    pub fn delta(
        &mut self,
        subject: u32,
        changes: Vec<SceneAnimationChange>,
        now: Instant,
    ) -> Vec<PlayerClipChange> {
        let Some(held) = self
            .subjects
            .get_mut(&subject)
            .filter(|_| !changes.is_empty())
        else {
            return Vec::new();
        };
        for change in changes {
            let Some(animation) = change.animation else {
                continue;
            };
            let age = Duration::from_millis(change.age_ms.into()).min(Self::MAX_AGE);
            let made_at = now.checked_sub(age).unwrap_or(now);
            held.waiting
                .push(overlay(&mut held.clip, animation, made_at));
        }
        held.take_ready(&self.files, now)
    }

    /// The server named a file: the changes that waited for it go out.
    pub fn named(&mut self, key: SceneContentKey, now: Instant) -> Vec<(u32, PlayerClipChange)> {
        if !is_hash(&key.scene_hash) || !is_hash(&key.content_hash) {
            return Vec::new();
        }
        let subjects = &mut self.subjects;
        self.files.insert(key, || {
            subjects.values().flat_map(SubjectClip::ids).collect()
        });
        let mut ready = Vec::new();
        for (id, subject) in subjects.iter_mut() {
            if !subject.waiting.is_empty() {
                let changes = subject.take_ready(&self.files, now);
                ready.extend(changes.into_iter().map(|change| (*id, change)));
            }
        }
        ready
    }
}

/// Puts what a delta says on top of the clip held; `clip` 0 ends it.
fn overlay(
    held: &mut Option<SceneAnimation>,
    change: SceneAnimation,
    made_at: Instant,
) -> WireChange {
    if change.clip == Some(0) {
        *held = None;
        return WireChange {
            made_at,
            clip: None,
            seek: None,
            sounds: Vec::new(),
        };
    }
    let clip = held.get_or_insert_with(Default::default);
    clip.clip = change.clip.or(clip.clip);
    clip.speed = change.speed.or(clip.speed);
    clip.transition_seconds = change.transition_seconds.or(clip.transition_seconds);
    clip.flags = change.flags.or(clip.flags);
    clip.tilt_pitch = change.tilt_pitch.or(clip.tilt_pitch);
    clip.tilt_roll = change.tilt_roll.or(clip.tilt_roll);
    WireChange {
        made_at,
        clip: Some(clip.clone()),
        seek: change.seek_count.and(change.playback_time),
        sounds: change
            .sound_count
            .map(|_| change.sounds)
            .unwrap_or_default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SUBJECT: u32 = 7;

    fn clip(hash: &str) -> PlayerClip {
        PlayerClip {
            scene: "scene".into(),
            hash: hash.into(),
            speed: 1.0,
            ..Default::default()
        }
    }

    fn plays(clip: PlayerClip) -> PlayerClipChange {
        PlayerClipChange {
            clip: Some(clip),
            ..Default::default()
        }
    }

    fn key(id: u32, hash: &str) -> SceneContentKey {
        SceneContentKey {
            id,
            scene_hash: "scene".into(),
            content_hash: hash.into(),
        }
    }

    fn at(age_ms: u32, animation: SceneAnimation) -> SceneAnimationChange {
        SceneAnimationChange {
            age_ms,
            animation: Some(animation),
        }
    }

    fn names(id: u32) -> SceneAnimation {
        SceneAnimation {
            clip: Some(id),
            ..Default::default()
        }
    }

    fn hashes(changes: &[PlayerClipChange]) -> Vec<Option<&str>> {
        let clips = changes.iter().map(|change| change.clip.as_ref());
        clips.map(|clip| clip.map(|c| c.hash.as_str())).collect()
    }

    #[test]
    fn a_file_is_registered_once_and_before_the_state_that_names_it() {
        let now = Instant::now();
        let mut sender = ClipSender::default();
        assert_eq!(sender.next(now), (None, Vec::new()));
        sender.set(PlayerClipChange {
            sounds: vec!["step".into()],
            seek: Some(0.5),
            ..plays(clip("run"))
        });
        let (state, files) = sender.next(now);
        let state = state.unwrap();
        assert_eq!((state.clip, state.playback_time), (Some(1), Some(0.5)));
        assert_eq!(state.sounds, [2]);
        let files: Vec<_> = files.iter().map(|f| (f.index, &*f.content_hash)).collect();
        assert_eq!(files, [(1, "run"), (2, "step")]);

        // what happens once goes in one state, and the start of an emote does not repeat it
        assert_eq!(sender.last(), Some(names(1)));
        assert_eq!(sender.next(now), (Some(names(1)), Vec::new()));
        sender.set(PlayerClipChange::default());
        assert_eq!(sender.next(now), (None, Vec::new()));
    }

    #[test]
    fn defaults_are_left_out_and_the_rest_is_within_a_step() {
        assert_eq!(playback(&clip("idle")), SceneAnimation::default());
        let sent = playback(&PlayerClip {
            speed: 1.5,
            transition: 0.2,
            looping: true,
            idle: true,
            tilt_roll: -30.0,
            ..clip("bank")
        });
        assert_eq!(sent.flags, Some(3));
        assert!((sent.speed_dequantized().unwrap() - 1.5).abs() < 0.02);
        assert!((sent.transition_seconds_dequantized().unwrap() - 0.2).abs() < 0.02);
        assert!((sent.tilt_roll_dequantized().unwrap() + 30.0).abs() < 0.8);
        assert_eq!(sent.tilt_pitch, None);
    }

    #[test]
    fn too_many_new_files_wait_and_the_last_clip_goes_on() {
        let start = Instant::now();
        let mut sender = ClipSender::default();
        let mut registered = 0;
        for index in 0..20 {
            sender.set(plays(clip(&format!("clip-{index}"))));
            registered += sender.next(start).1.len();
        }
        assert_eq!(registered, 16);
        assert_eq!(sender.last(), Some(names(16)));
        let (state, files) = sender.next(start + Duration::from_secs(1));
        assert_eq!((state, files.len()), (Some(names(17)), 1));
        assert_eq!(files[0].content_hash, "clip-19");
    }

    #[test]
    fn a_file_about_to_be_forgotten_by_the_server_takes_a_new_index() {
        let mut now = Instant::now();
        let mut files = SentFiles::default();
        for index in 0..240 {
            now += Duration::from_secs(1);
            files.index_of("scene", &format!("clip-{index}"), now);
        }
        assert_eq!(files.index_of("scene", "clip-0", now), Some(1));
        now += Duration::from_secs(1);
        assert_eq!(files.index_of("scene", "clip-240", now), Some(241));
        assert_eq!(files.index_of("scene", "clip-0", now), Some(242));
    }

    #[test]
    fn a_hash_that_the_server_would_refuse_is_not_sent() {
        let mut sender = ClipSender::default();
        for hash in ["", &"x".repeat(MAX_HASH_BYTES + 1)] {
            sender.set(plays(clip(hash)));
            assert_eq!(sender.next(Instant::now()), (None, Vec::new()));
        }
    }

    #[test]
    fn a_change_waits_for_its_name_and_keeps_its_age() {
        let now = Instant::now() + Duration::from_secs(120);
        let mut clips = ClipReceiver::default();
        assert_eq!(hashes(&clips.joined(SUBJECT, None, now)), [None]);
        let run = SceneAnimation {
            playback_time: Some(0.5),
            seek_count: Some(1),
            sounds: vec![2],
            sound_count: Some(1),
            ..names(1)
        };
        assert!(clips.delta(SUBJECT, vec![at(40, run)], now).is_empty());
        assert!(clips.named(key(1, "run"), now).is_empty());
        let later = now + Duration::from_millis(60);
        let ready = clips.named(key(2, "step"), later);
        assert_eq!(ready.len(), 1);
        let (subject, change) = &ready[0];
        assert_eq!((*subject, change.seek), (SUBJECT, Some(0.5)));
        assert_eq!(change.clip, Some(clip("run")));
        assert_eq!(change.sounds, ["step"]);
        assert!((change.age - 0.1).abs() < 1e-3);
    }

    #[test]
    fn a_delta_goes_on_top_of_the_clip_held() {
        let now = Instant::now();
        let mut clips = ClipReceiver::default();
        clips.named(key(1, "swim"), now);
        clips.joined(SUBJECT, Some(names(1)), now);
        let faster = SceneAnimation {
            speed: Some(SceneAnimation::speed_quantized(2.0)),
            flags: Some(SceneAnimationFlags::SafLoop as u32),
            // without its count it is not a new one
            playback_time: Some(0.5),
            ..Default::default()
        };
        let changes = clips.delta(SUBJECT, vec![at(0, faster), at(0, names(0))], now);
        assert_eq!(hashes(&changes), [Some("swim"), None]);
        let first = changes[0].clip.as_ref().unwrap();
        assert!(first.looping && (first.speed - 2.0).abs() < 0.02);
        assert_eq!(changes[0].seek, None);
    }

    #[test]
    fn a_whole_state_is_news_only_with_another_clip() {
        let now = Instant::now();
        let mut clips = ClipReceiver::default();
        clips.named(key(1, "swim"), now);
        clips.named(key(2, "walk"), now);
        let sounding = SceneAnimation {
            playback_time: Some(0.5),
            seek_count: Some(4),
            sounds: vec![2],
            sound_count: Some(9),
            ..names(1)
        };
        let joined = clips.joined(SUBJECT, Some(sounding.clone()), now);
        assert_eq!(joined, [plays(clip("swim"))]);
        assert!(clips.full(SUBJECT, Some(sounding), now).is_empty());
        let walk = clips.full(SUBJECT, Some(names(2)), now);
        assert_eq!(hashes(&walk), [Some("walk")]);
        assert_eq!(hashes(&clips.full(SUBJECT, None, now)), [None]);
        clips.left(SUBJECT);
        assert!(clips.full(SUBJECT, Some(names(1)), now).is_empty());
    }

    #[test]
    fn a_clip_that_can_show_replaces_the_ones_that_still_wait() {
        let now = Instant::now();
        let mut clips = ClipReceiver::default();
        clips.named(key(2, "walk"), now);
        clips.joined(SUBJECT, None, now);
        let changes = vec![at(50, names(1)), at(0, names(2)), at(0, names(3))];
        assert_eq!(hashes(&clips.delta(SUBJECT, changes, now)), [Some("walk")]);
        assert!(clips.named(key(1, "late"), now).is_empty());
        assert_eq!(clips.named(key(3, "jump"), now).len(), 1);
    }

    #[test]
    fn old_names_are_kept_while_they_play() {
        let now = Instant::now();
        let mut clips = ClipReceiver::default();
        clips.named(key(1, "swim"), now);
        clips.joined(SUBJECT, Some(names(1)), now);
        for id in 2..1100 {
            clips.named(key(id, "other"), now);
        }
        assert!(clips.files.by_id.contains_key(&1));
        assert!(!clips.files.by_id.contains_key(&2));
        clips.left(SUBJECT);
        clips.named(key(1100, "other"), now);
        assert!(!clips.files.by_id.contains_key(&1));
        assert_eq!(clips.files.by_id.len(), NamedFiles::MAX_TOLD);
    }
}
