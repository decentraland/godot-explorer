//! Shows on the player's avatar the movement that a scene controls (`AvatarMovement`).
//!
//! `SceneManager` moves the body and the avatar plays the scene's clip. This also sets the flags the
//! native controller would, from the clip's name and the velocity: the camera and remote peers read
//! them, and they pose the avatar when the scene names no clip.

use godot::prelude::*;

use super::{
    body::{
        Player, DEFAULT_CAMERA_FOV, GLIDE_CLOSED, GLIDE_CLOSING, GLIDE_GLIDING, GLIDE_OPENING,
        SPRINTING_CAMERA_FOV,
    },
    movement_systems::{FALL_ANIM_SPEED, KIND_IDLE, KIND_JOG, KIND_RUN, KIND_WALK},
};
use crate::{
    avatars::avatar::scene_clip::SceneClip,
    comms::player_clip::PlayerClip,
    godot_classes::{dcl_global::DclGlobal, dcl_player_movement::DclPlayerMovement},
};

/// Speeds (m/s) that part the gaits when the scene names no known clip.
const STILL_SPEED: f32 = 0.1;
const WALK_MAX_SPEED: f32 = 3.0;
const JOG_MAX_SPEED: f32 = 9.0;

/// What the avatar does in a clip of the movement scene.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Clip {
    gait: i32,
    grounded: bool,
    /// Jumps since the ground.
    jumps: i32,
    glide: i32,
    stunned: bool,
}

/// The movement scene's clips, by file name.
fn known_clip(name: &str) -> Option<Clip> {
    let on_ground = |gait| Clip {
        gait,
        grounded: true,
        jumps: 0,
        glide: GLIDE_CLOSED,
        stunned: false,
    };
    let in_air = |gait, jumps| Clip {
        grounded: false,
        jumps,
        ..on_ground(gait)
    };
    let gliding = |gait, glide| Clip {
        glide,
        ..in_air(gait, 2)
    };
    let glide_end = |gait| Clip {
        glide: GLIDE_CLOSING,
        ..on_ground(gait)
    };
    let stunned = Clip {
        stunned: true,
        ..on_ground(KIND_IDLE)
    };
    Some(match name {
        "Idle" => on_ground(KIND_IDLE),
        "Walk" => on_ground(KIND_WALK),
        "Jog" => on_ground(KIND_JOG),
        "Run" => on_ground(KIND_RUN),
        "Jump_Start" => in_air(KIND_WALK, 1),
        "Jump_Mid" => in_air(KIND_WALK, 1),
        "Jump_Fall_Loop" => in_air(KIND_WALK, 0),
        "Idle_Jump_End" => on_ground(KIND_IDLE),
        "Jog_Jump_Start" => in_air(KIND_JOG, 1),
        "Jog_Jump_Mid" => in_air(KIND_JOG, 1),
        "Jog_Jump_Fall_Loop" => in_air(KIND_JOG, 0),
        "Jog_Jump_End" => on_ground(KIND_JOG),
        "Run_Jump_Start" => in_air(KIND_RUN, 1),
        "Run_Jump_Mid" => in_air(KIND_RUN, 1),
        "Run_Jump_Fall_Loop" => in_air(KIND_RUN, 0),
        "Run_Jump_End" => on_ground(KIND_RUN),
        "Long_Fall_Loop" => in_air(KIND_IDLE, 0),
        "Slide" => in_air(KIND_IDLE, 0),
        "Hard_Landing_Enter" => stunned,
        "Hard_Landing_Loop" => stunned,
        "Hard_Landing_Exit" => on_ground(KIND_IDLE),
        "DoubleJump_Base" => in_air(KIND_IDLE, 2),
        "DoubleJump_Base_Right" => in_air(KIND_IDLE, 2),
        "DoubleJump_Jog" => in_air(KIND_JOG, 2),
        "DoubleJump_Jog_Right" => in_air(KIND_JOG, 2),
        "DoubleJump_Run" => in_air(KIND_RUN, 2),
        "DoubleJump_Run_Right" => in_air(KIND_RUN, 2),
        "Gliding_AvatarStartRig" => gliding(KIND_IDLE, GLIDE_OPENING),
        "Gliding_AvatarIdleRig" => gliding(KIND_IDLE, GLIDE_GLIDING),
        "Gliding_AvatarForwardRig" => gliding(KIND_JOG, GLIDE_GLIDING),
        "Gliding_AvatarEndRig" => Clip {
            grounded: false,
            ..glide_end(KIND_IDLE)
        },
        "Gliding_Idle_Jump_EndRig" => glide_end(KIND_IDLE),
        "Gliding_Jog_Jump_EndRig" => glide_end(KIND_JOG),
        "Gliding_Run_Jump_EndRig" => glide_end(KIND_RUN),
        _ => return None,
    })
}

/// The clip's file name without its folder and extension.
fn clip_name(src: &str) -> &str {
    let file = src.rsplit('/').next().unwrap_or(src);
    file.rsplit_once('.').map_or(file, |(name, _)| name)
}

#[derive(Default)]
pub(super) struct SceneDriven {
    /// True while a scene moves the player and the native controller stands aside.
    pub active: bool,
    clip_src: String,
    clip_name: String,
    clip: Option<Clip>,
}

/// The scene's clip as the other players are told of it, with the sounds to play once.
fn told_clip(movement: &DclPlayerMovement) -> Option<(PlayerClip, u32, Vec<String>)> {
    let clip = movement.clip.as_ref()?;
    let content = &clip.source.content;
    let sounds = clip.sounds.iter();
    Some((
        PlayerClip {
            scene: movement.scene_hash.clone(),
            hash: clip.source.hash.clone(),
            speed: clip.speed,
            transition: clip.transition,
            looping: clip.looping,
            idle: clip.idle,
            tilt_pitch: movement.tilt.x,
            tilt_roll: movement.tilt.y,
        },
        clip.play,
        sounds
            .filter_map(|sound| content.get_hash(sound).cloned())
            .collect(),
    ))
}

impl SceneDriven {
    fn play(&mut self, clip: Option<&SceneClip>) {
        let src = clip.map_or("", |clip| clip.source.src.as_str());
        if self.clip_src != src {
            self.clip_src = src.to_string();
            self.clip_name = clip_name(src).to_string();
            self.clip = known_clip(&self.clip_name);
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct AvatarState {
    gait: i32,
    speed: f32,
    rise: bool,
    fall: bool,
    fall_fast: bool,
    long_fall: bool,
    grounded: bool,
    jump_count: i32,
    glide_state: i32,
    stunned: bool,
}

/// `last_jump_count` holds through a fall, whose clips name no jump.
fn resolve_state(
    name: &str,
    clip: Option<Clip>,
    velocity: Vector3,
    on_ground: bool,
    last_jump_count: i32,
) -> AvatarState {
    let speed = Vector2::new(velocity.x, velocity.z).length();
    let grounded = clip.map_or(on_ground, |clip| clip.grounded);
    let glide_state = clip.map_or(GLIDE_CLOSED, |clip| clip.glide);
    let gliding = glide_state == GLIDE_OPENING || glide_state == GLIDE_GLIDING;
    let free_flight = !grounded && !gliding;

    let mut jump_count = clip.map_or(0, |clip| clip.jumps);
    if jump_count == 1 && velocity.y <= 0.0 {
        // The jump clips also open a fall from a ledge.
        jump_count = 0;
    }
    if !grounded {
        jump_count = jump_count.max(last_jump_count);
    }

    let gait = if grounded && speed < STILL_SPEED {
        KIND_IDLE
    } else {
        clip.map_or_else(|| gait_of_speed(speed), |clip| clip.gait)
    };

    AvatarState {
        gait,
        speed,
        rise: free_flight && velocity.y > 0.3,
        fall: free_flight && velocity.y < -0.3,
        fall_fast: free_flight && velocity.y < -FALL_ANIM_SPEED,
        long_fall: free_flight && name == "Long_Fall_Loop",
        grounded,
        jump_count,
        glide_state,
        stunned: clip.is_some_and(|clip| clip.stunned),
    }
}

fn gait_of_speed(speed: f32) -> i32 {
    match speed {
        s if s < STILL_SPEED => KIND_IDLE,
        s if s <= WALK_MAX_SPEED => KIND_WALK,
        s if s <= JOG_MAX_SPEED => KIND_JOG,
        _ => KIND_RUN,
    }
}

impl Player {
    pub(super) fn on_moved_by_scene(&mut self, mut movement: Gd<DclPlayerMovement>) {
        let mut movement = movement.bind_mut();
        if !movement.driven {
            self.scene_driven = SceneDriven::default();
            self.clip_outbox.show(None, 0, None, Vec::new());
            if let Some(avatar) = &mut self.avatar {
                avatar.bind_mut().set_scene_clip(None);
            }
            self.resume_native_movement(movement.velocity);
            return;
        }

        self.scene_driven.active = true;
        movement.world_focused = DclGlobal::explorer_has_focus();
        self.scene_driven.play(movement.clip.as_ref());
        let (clip, play, sounds) = told_clip(&movement)
            .map(|(clip, play, sounds)| (Some(clip), play, sounds))
            .unwrap_or_default();
        self.clip_outbox.show(clip, play, movement.jumped, sounds);

        let state = resolve_state(
            &self.scene_driven.clip_name,
            self.scene_driven.clip,
            movement.velocity,
            movement.grounded,
            self.jump_count,
        );
        self.follow_scene_movement(movement.velocity, &state, movement.delta);

        let Some(avatar) = &mut self.avatar else {
            return;
        };
        let mut avatar = avatar.bind_mut();
        avatar.walk = state.gait == KIND_WALK;
        avatar.jog = state.gait == KIND_JOG;
        avatar.run = state.gait == KIND_RUN;
        avatar.movement_speed = state.speed;
        avatar.rise = state.rise;
        avatar.fall = state.fall;
        avatar.fall_fast = state.fall_fast;
        avatar.long_fall = state.long_fall;
        avatar.land = state.grounded;
        avatar.is_grounded = state.grounded;
        avatar.jump_count = state.jump_count;
        avatar.glide_state = state.glide_state;
        avatar.stunned = state.stunned;

        let interrupts = movement.clip.as_ref().is_some_and(|clip| !clip.idle);
        avatar.prepare_scene_clips(std::mem::take(&mut movement.upcoming_clips));
        movement.clip_status = avatar.set_scene_clip(movement.clip.clone());
        movement.animation_held = avatar.emote.playing_single || avatar.emote.playing_mixed;
        if movement.animation_held && interrupts {
            avatar.stop_emote();
        }
    }

    /// The state that the HUD, the camera and comms read from the player.
    fn follow_scene_movement(&mut self, velocity: Vector3, state: &AvatarState, delta: f32) {
        self.base_mut().set_velocity(velocity);
        if state.jump_count > self.jump_count {
            self.time_since_last_jump = 0.0;
        }
        if self.glide_state != GLIDE_CLOSED && state.glide_state == GLIDE_CLOSED {
            self.time_since_glide_end = 0.0;
        }
        self.jump_count = state.jump_count;
        self.glide_state = state.glide_state;
        self.time_since_last_jump = (self.time_since_last_jump + delta).min(1000.0);
        self.time_since_glide_end = (self.time_since_glide_end + delta).min(1000.0);
        self.jump_action_grounded = state.grounded;
        if state.grounded {
            self.time_falling = 0.0;
            self.ground_distance = 0.0;
        } else {
            self.time_falling += delta;
            self.ground_distance = self.measure_ground_distance();
        }
        if let Some(camera) = &mut self.camera {
            camera.bind_mut().set_target_fov(if state.gait == KIND_RUN {
                SPRINTING_CAMERA_FOV
            } else {
                DEFAULT_CAMERA_FOV
            });
        }
    }

    /// The scene let go of the player: the native controller goes on from where it is.
    fn resume_native_movement(&mut self, velocity: Vector3) {
        self.base_mut().set_velocity(velocity);
        self.external_velocity = Vector3::ZERO;
        self.hard_landing_timer = 0.0;
        self.movement.platform = None;
        let position = self.base().get_global_position();
        self.last_position = position;
        self.reset_airborne_state(position.y);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STILL: Vector3 = Vector3::ZERO;

    fn state(name: &str, velocity: Vector3, on_ground: bool, jumps: i32) -> AvatarState {
        resolve_state(name, known_clip(name), velocity, on_ground, jumps)
    }

    #[test]
    fn a_clip_is_known_by_its_file_name() {
        assert_eq!(
            clip_name("assets/animations/Jog_Jump_End.glb"),
            "Jog_Jump_End"
        );
        assert_eq!(clip_name("Idle"), "Idle");
        assert_eq!(clip_name(""), "");
    }

    #[test]
    fn ground_clips_set_the_gait() {
        assert_eq!(state("Idle", STILL, true, 0).gait, KIND_IDLE);
        let jog = state("Jog", Vector3::new(0.0, 0.0, -8.0), true, 0);
        assert_eq!((jog.gait, jog.speed, jog.grounded), (KIND_JOG, 8.0, true));
        let run = state("Run", Vector3::new(0.0, 0.0, -10.0), true, 0);
        assert_eq!(run.gait, KIND_RUN);
        // Against a wall the scene may keep the gait's clip: the feet stop anyway.
        assert_eq!(state("Run", STILL, true, 0).gait, KIND_IDLE);
    }

    #[test]
    fn the_clip_decides_the_takeoff_and_a_fall_keeps_the_jumps() {
        // A jump leaves the ground in its first frame, before the engine finds it did.
        let takeoff = state("Jump_Start", Vector3::new(0.0, 8.0, 0.0), true, 0);
        assert!(!takeoff.grounded && takeoff.rise && !takeoff.fall);
        assert_eq!(takeoff.jump_count, 1);
        let ledge = state("Jump_Start", Vector3::new(0.0, -1.0, 0.0), false, 0);
        assert!(ledge.fall);
        assert_eq!(ledge.jump_count, 0);
        let descent = state("Jump_Mid", Vector3::new(0.0, -1.0, 0.0), false, 1);
        assert_eq!(descent.jump_count, 1);
        let second = state(
            "DoubleJump_Jog_Right",
            Vector3::new(0.0, 8.0, 0.0),
            false,
            1,
        );
        assert_eq!((second.jump_count, second.rise), (2, true));
        let falling = state("Jog_Jump_Fall_Loop", Vector3::new(0.0, -6.0, 0.0), false, 2);
        assert!(falling.fall && falling.fall_fast && !falling.long_fall);
        assert_eq!(falling.jump_count, 2);
        assert!(state("Long_Fall_Loop", Vector3::new(0.0, -20.0, 0.0), false, 0).long_fall);
        assert_eq!(state("Jog_Jump_End", STILL, true, 2).jump_count, 0);
    }

    #[test]
    fn a_glide_goes_down_without_falling() {
        let down = Vector3::new(0.0, -1.0, -6.0);
        let opening = state("Gliding_AvatarStartRig", down, false, 2);
        assert_eq!((opening.glide_state, opening.fall), (GLIDE_OPENING, false));
        let gliding = state("Gliding_AvatarForwardRig", down, false, 2);
        assert_eq!((gliding.glide_state, gliding.fall), (GLIDE_GLIDING, false));
        assert!(!gliding.grounded);
        let closing = state("Gliding_Jog_Jump_EndRig", STILL, true, 2);
        assert_eq!(
            (closing.glide_state, closing.grounded),
            (GLIDE_CLOSING, true)
        );
        assert!(state("Hard_Landing_Loop", STILL, true, 0).stunned);
    }

    #[test]
    fn without_a_known_clip_speed_and_ground_decide() {
        let own = state("Backflip", Vector3::new(0.0, 0.0, -2.0), true, 0);
        assert_eq!((own.gait, own.grounded), (KIND_WALK, true));
        assert_eq!(
            state("", Vector3::new(5.0, 0.0, 0.0), true, 0).gait,
            KIND_JOG
        );
        let fall = state("", Vector3::new(0.0, -5.0, 0.0), false, 1);
        assert!(fall.fall && !fall.grounded);
    }
}
