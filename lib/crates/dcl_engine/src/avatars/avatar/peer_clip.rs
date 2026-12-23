//! The clip a scene plays on another player, told by that player over Pulse.
//!
//! The avatar is drawn a little behind the packets, so each change waits until the drawing gets to
//! the moment it was made at.

use std::collections::VecDeque;

use godot::prelude::*;

use super::{
    clip_clock::{usable_speed, usable_transition, AnimationClock},
    scene_clip::{ClipSource, SceneClip},
};
use crate::{
    comms::player_clip::{PlayerClip, PlayerClipChange},
    content::content_mapping::{ContentMappingAndUrl, ContentMappingAndUrlRef},
    dcl::{
        common::content_entity::TypedIpfsRef,
        components::proto_components::sdk::components::MovementAnimation,
    },
    fetcher::globals,
    godot_classes::dcl_avatar::DclAvatar,
};

/// Changes that can wait. A player that sends more loses the oldest.
const MAX_WAITING: usize = 64;
/// Time constant (s) of the lean following its newest value, as in dcl-one's explorer.
const TILT_BLEND: f32 = 0.1;

#[derive(Default)]
pub struct PeerClip {
    /// Oldest first, each with the moment to show it, in the time of the packets.
    waiting: VecDeque<(f64, PlayerClipChange)>,
    playing: Option<Playing>,
    clock: AnimationClock,
    /// The lean drawn, radians.
    tilt: Vector2,
}

struct Playing {
    clip: PlayerClip,
    animation: MovementAnimation,
    content: ContentMappingAndUrlRef,
}

impl PeerClip {
    /// `now`: the time that packets arriving now are stamped with.
    pub fn queue(&mut self, change: PlayerClipChange, now: f64) {
        if self.waiting.len() >= MAX_WAITING {
            self.waiting.pop_front();
        }
        let at = now - change.age as f64;
        self.waiting.push_back((at, change));
    }

    /// What happened until `shown`, the moment that the avatar is drawn at.
    fn take_due(&mut self, shown: f64) -> Option<PlayerClipChange> {
        let mut due: Option<PlayerClipChange> = None;
        while self.waiting.front().is_some_and(|(at, _)| *at <= shown) {
            let (_, change) = self.waiting.pop_front()?;
            due = Some(match due {
                Some(before) => before.then(change),
                None => change,
            });
        }
        due
    }

    /// Follows the clip's lean, or straightens up without one.
    fn lean(&mut self, delta: f32) -> Vector2 {
        let wanted = self.playing.as_ref().map_or(Vector2::ZERO, |playing| {
            Vector2::new(playing.clip.tilt_pitch, playing.clip.tilt_roll) * 1f32.to_radians()
        });
        if self.tilt != wanted {
            self.tilt = self.tilt.lerp(wanted, 1.0 - (-delta / TILT_BLEND).exp());
            if self.tilt.distance_to(wanted) < 1e-4 {
                self.tilt = wanted;
            }
        }
        self.tilt
    }
}

/// The files that a change names, each by its hash: this client may not have the scene, and then
/// its files are asked of the realm.
fn files_of(clip: &PlayerClip, sounds: &[String]) -> ContentMappingAndUrlRef {
    let scene_url = globals::scene_runner().bind().content_url_of(&clip.scene);
    let base_url = scene_url.unwrap_or_else(|| {
        let realm = globals::realm();
        let realm = realm.bind();
        format!("{}contents/", realm.content_base_url)
    });
    let file = |file: String, hash: &String| TypedIpfsRef {
        file,
        hash: hash.clone(),
    };
    let mut files = vec![file(clip_path(&clip.hash), &clip.hash)];
    files.extend(sounds.iter().map(|hash| file(hash.clone(), hash)));
    ContentMappingAndUrlRef::new(ContentMappingAndUrl::from_base_url_and_content(
        base_url, files,
    ))
}

fn clip_path(hash: &str) -> String {
    format!("{hash}.glb")
}

impl DclAvatar {
    /// Plays the peer's clip as of `shown`. Returns its lean (pitch, roll).
    pub(crate) fn play_peer_clip(&mut self, shown: f64, delta: f32) -> Vector2 {
        let change = self.peer_clip.take_due(shown);
        let fresh = change.is_some();
        if !fresh && self.peer_clip.playing.is_none() {
            return self.peer_clip.lean(delta);
        }
        let mut sounds = Vec::new();
        if let Some(change) = change {
            if !self.hidden && !self.blocked {
                sounds = change.sounds;
            }
            self.peer_clip.playing = change.clip.map(|clip| Playing {
                animation: MovementAnimation {
                    src: clip_path(&clip.hash),
                    r#loop: clip.looping,
                    speed: clip.speed,
                    playback_time: change.seek,
                    ..Default::default()
                },
                content: files_of(&clip, &sounds),
                clip,
            });
        }

        let status = self.scene_clips.status();
        let emoting = self.emote.playing_single || self.emote.playing_mixed;
        let peer = &mut self.peer_clip;
        let playing = peer.playing.as_ref();
        peer.clock.advance(
            playing.map(|playing| &playing.animation),
            fresh,
            delta,
            status,
            emoting,
        );
        let clip = playing.map(|playing| SceneClip {
            source: ClipSource {
                src: playing.animation.src.clone(),
                hash: playing.clip.hash.clone(),
                content: playing.content.clone(),
            },
            play: peer.clock.play,
            time: peer.clock.time,
            speed: usable_speed(playing.clip.speed),
            looping: playing.clip.looping,
            idle: playing.clip.idle,
            transition: usable_transition(Some(playing.clip.transition)),
            sounds,
        });
        let tilt = peer.lean(delta);
        self.set_scene_clip(clip);
        tilt
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(hash: &str, age: f32) -> PlayerClipChange {
        PlayerClipChange {
            clip: Some(PlayerClip {
                scene: "scene".into(),
                hash: hash.into(),
                tilt_roll: 30.0,
                ..Default::default()
            }),
            age,
            ..Default::default()
        }
    }

    fn hash_of(change: Option<PlayerClipChange>) -> Option<String> {
        change?.clip.map(|clip| clip.hash)
    }

    #[test]
    fn a_change_waits_until_the_avatar_is_drawn_at_its_moment() {
        let mut peer = PeerClip::default();
        peer.queue(change("jump", 0.05), 10.0);
        peer.queue(change("fall", 0.0), 10.0);
        assert_eq!(hash_of(peer.take_due(9.9)), None);
        assert_eq!(hash_of(peer.take_due(9.96)).as_deref(), Some("jump"));
        assert_eq!(hash_of(peer.take_due(9.97)), None);
        assert_eq!(hash_of(peer.take_due(10.0)).as_deref(), Some("fall"));
    }

    #[test]
    fn changes_due_at_once_end_in_the_newest() {
        let mut peer = PeerClip::default();
        peer.queue(change("jump", 0.2), 10.0);
        peer.queue(change("land", 0.1), 10.0);
        assert_eq!(hash_of(peer.take_due(10.0)).as_deref(), Some("land"));
        for _ in 0..2 * MAX_WAITING {
            peer.queue(change("run", 0.0), 20.0);
        }
        assert_eq!(peer.waiting.len(), MAX_WAITING);
    }

    #[test]
    fn the_lean_blends_in_and_out() {
        let mut peer = PeerClip::default();
        let clip = change("bank", 0.0).clip.unwrap();
        peer.playing = Some(Playing {
            clip,
            animation: MovementAnimation::default(),
            content: Default::default(),
        });
        let first = peer.lean(0.016).y;
        assert!(first > 0.0 && first < 10f32.to_radians());
        for _ in 0..200 {
            peer.lean(0.016);
        }
        assert_eq!(peer.tilt.y, 30f32.to_radians());
        peer.playing = None;
        for _ in 0..200 {
            peer.lean(0.016);
        }
        assert_eq!(peer.tilt, Vector2::ZERO);
    }
}
