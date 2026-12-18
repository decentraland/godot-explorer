use std::collections::HashSet;

use ethers_core::types::H160;
use glam::Vec3;
use godot::prelude::*;

use crate::{
    av::livestream_output,
    avatars::avatar_scene::AvatarScene,
    comms::{
        livestream::{
            audio_ring::AudioRing, frame_slot::RgbaFrame, registry::StreamDemand, StreamSource,
        },
        profile::UserProfile,
        sink::{AvatarSink, SceneSink, SocialLists},
    },
    dcl::components::proto_components::kernel::comms::rfc4,
    godot_classes::{dcl_global::DclGlobal, dcl_social_blacklist::DclSocialBlacklist},
};

fn to_godot_vec3(v: Vec3) -> Vector3 {
    Vector3::new(v.x, v.y, v.z)
}

fn voice_frame(samples: &[i16]) -> PackedVector2Array {
    PackedVector2Array::from_iter(samples.iter().map(|c| {
        let val = (*c as f32) / (i16::MAX as f32);
        Vector2 { x: val, y: val }
    }))
}

impl AvatarSink for Gd<AvatarScene> {
    fn add_avatar(&mut self, alias: u32, address: &H160) {
        self.bind_mut()
            .queue_avatar(alias, GString::from(&format!("{:#x}", address)));
    }

    fn remove_avatar(&mut self, alias: u32) {
        self.bind_mut().remove_avatar(alias);
    }

    fn clean(&mut self) {
        self.bind_mut().clean();
    }

    fn update_profile(&mut self, alias: u32, profile: &UserProfile) {
        self.bind_mut().update_avatar_by_alias(alias, profile);
    }

    fn set_profile_status(&mut self, alias: u32, status: &str) {
        self.bind_mut().set_avatar_profile_status(alias, status);
    }

    fn set_blocked(&mut self, alias: u32, blocked: bool) {
        self.bind_mut().set_avatar_blocked(alias, blocked);
    }

    fn set_version(&mut self, address: &H160, version: &str) {
        if DclGlobal::is_production() {
            return;
        }
        self.bind_mut().set_avatar_version_by_address(
            GString::from(&format!("{:#x}", address)),
            GString::from(version),
        );
    }

    fn update_movement(&mut self, alias: u32, movement: &rfc4::Movement) {
        self.bind_mut()
            .update_avatar_transform_with_movement(alias, movement);
    }

    fn update_position(&mut self, alias: u32, position: &rfc4::Position) {
        self.bind_mut()
            .update_avatar_transform_with_rfc4_position(alias, position);
    }

    fn update_movement_compressed(
        &mut self,
        alias: u32,
        position: Vec3,
        rotation_rad: f32,
        timestamp: f32,
        velocity: Vec3,
        is_grounded: bool,
    ) {
        self.bind_mut()
            .update_avatar_transform_with_movement_compressed(
                alias,
                to_godot_vec3(position),
                rotation_rad,
                timestamp,
                to_godot_vec3(velocity),
                is_grounded,
            );
    }

    fn play_emote(&mut self, alias: u32, urn: &str, mask: i64) {
        self.bind_mut().play_emote(alias, urn, mask);
    }

    fn stop_emote(&mut self, alias: u32) {
        self.bind_mut().stop_emote(alias);
    }

    fn reset_movement_dedup(&mut self, alias: u32) {
        self.bind_mut().reset_movement_dedup(alias);
    }

    fn spawn_voice_channel(
        &mut self,
        alias: u32,
        sample_rate: u32,
        num_channels: u32,
        samples_per_channel: u32,
    ) {
        self.bind_mut()
            .spawn_voice_channel(alias, sample_rate, num_channels, samples_per_channel);
    }

    fn push_voice_frame(&mut self, alias: u32, samples: &[i16]) {
        self.bind_mut()
            .push_voice_frame(alias, voice_frame(samples));
    }
}

/// The scenes' `livekit-video://` screens, through the global scene runner.
pub struct GlobalSceneSink;

impl SceneSink for GlobalSceneSink {
    fn stream_demand(&mut self) -> StreamDemand {
        let mut demand = StreamDemand::default();
        let mut scene_runner = DclGlobal::singleton().bind().scene_runner.clone();
        for (_, scene) in scene_runner.bind_mut().get_all_scenes_mut().iter() {
            for entity in &scene.livekit_video_player_entities {
                let Some(player) = scene.video_players.get(entity) else {
                    continue;
                };
                if let Some((source, volume)) = player.bind().livekit_demand() {
                    demand.sources.insert(source);
                    demand.volume = demand.volume.max(volume);
                }
            }
        }
        demand
    }

    fn show_stream_frame(&mut self, source: &StreamSource, frame: RgbaFrame) -> Vec<u8> {
        livestream_output::show_frame(source, frame)
    }

    fn set_stream_live(&mut self, source: &StreamSource, live: bool) {
        livestream_output::set_live(source, live);
    }

    fn play_stream_audio(&mut self, track_sid: &str, audio: &AudioRing, volume: f32) {
        livestream_output::play_audio(track_sid, audio, volume);
    }

    fn stop_stream_audio(&mut self, track_sid: &str) {
        livestream_output::stop_audio(track_sid);
    }
}

impl SocialLists for Gd<DclSocialBlacklist> {
    fn sets(&self) -> (HashSet<H160>, HashSet<H160>) {
        let bind = self.bind();
        (bind.get_blocked_set().clone(), bind.get_muted_set().clone())
    }
}
