use std::collections::HashSet;

use ethers_core::types::H160;
use glam::Vec3;

use crate::{
    comms::{
        livestream::{
            audio_ring::AudioRing, frame_slot::RgbaFrame, registry::StreamDemand, StreamSource,
        },
        profile::UserProfile,
    },
    dcl::components::proto_components::kernel::comms::rfc4,
};

/// What the comms layer drives on the avatars; the engine implements it over `AvatarScene`.
pub trait AvatarSink {
    fn add_avatar(&mut self, alias: u32, address: &H160);
    fn remove_avatar(&mut self, alias: u32);
    fn clean(&mut self);
    fn update_profile(&mut self, alias: u32, profile: &UserProfile);
    fn set_profile_status(&mut self, alias: u32, status: &str);
    fn set_blocked(&mut self, alias: u32, blocked: bool);
    /// Shown as a label on non-production builds only; the sink decides.
    fn set_version(&mut self, address: &H160, version: &str);
    fn update_movement(&mut self, alias: u32, movement: &rfc4::Movement);
    fn update_position(&mut self, alias: u32, position: &rfc4::Position);
    fn update_movement_compressed(
        &mut self,
        alias: u32,
        position: Vec3,
        rotation_rad: f32,
        timestamp: f32,
        velocity: Vec3,
        is_grounded: bool,
    );
    /// `mask` uses the internal convention: -1 = full body, 0 = upper body.
    fn play_emote(&mut self, alias: u32, urn: &str, mask: i64);
    fn stop_emote(&mut self, alias: u32);
    fn reset_movement_dedup(&mut self, alias: u32);
    fn spawn_voice_channel(
        &mut self,
        alias: u32,
        sample_rate: u32,
        num_channels: u32,
        samples_per_channel: u32,
    );
    fn push_voice_frame(&mut self, alias: u32, samples: &[i16]);
}

/// The scenes' `livekit-video://` screens and the stream audio, fed by the stream registry.
pub trait SceneSink {
    /// What the screens in the player's scene show.
    fn stream_demand(&mut self) -> StreamDemand;
    /// The newest frame of `source`; its buffer comes back for reuse.
    fn show_stream_frame(&mut self, source: &StreamSource, frame: RgbaFrame) -> Vec<u8>;
    /// Whether a track backs `source`; without one its screens go black.
    fn set_stream_live(&mut self, source: &StreamSource, live: bool);
    fn play_stream_audio(&mut self, track_sid: &str, audio: &AudioRing, volume: f32);
    fn stop_stream_audio(&mut self, track_sid: &str);
}

pub trait SocialLists {
    /// `(blocked, muted)`.
    fn sets(&self) -> (HashSet<H160>, HashSet<H160>);
}
