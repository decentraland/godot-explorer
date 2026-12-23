//! Moves the player with the `AvatarMovement` of a scene.
//!
//! Runs at the end of the collect phase, when the controlling scene has just answered to this
//! frame's input, so its velocity is applied in the frame it was computed for. A scene that
//! misses the deadline keeps moving the player with its previous velocity. With no scene in
//! control the native controller (`player/body.rs`) moves the player as usual.

use std::{collections::HashSet, sync::Arc};

use godot::{
    classes::{CharacterBody3D, Node3D},
    prelude::*,
};

use super::{
    components::{
        asset_load::AssetLoadState,
        avatar_movement::{MovementFrame, MovementRequest, MovementStep},
    },
    scene::SceneType,
    scene_manager::SceneManager,
};
use crate::{
    avatars::avatar::scene_clip::{
        is_avatar_clip, time_in_clip, ClipSource, SceneClip, SceneClipStatus,
    },
    content::content_mapping::ContentMappingAndUrlRef,
    dcl::{
        components::proto_components::sdk::components::{
            pb_input_modifier::{Mode, StandardInput},
            AvatarAnimationState, MovementAnimation, PbInputModifier,
        },
        SceneId,
    },
    godot_classes::{dcl_global::DclGlobal, dcl_player_movement::DclPlayerMovement},
};

/// Longest frame (s) that moves the player whole, as many physics steps as Godot runs in one
/// (8 at 60 Hz). After a longer hitch the player falls behind, as with the native controller.
const MAX_STEP: f32 = 8.0 / 60.0;
/// Gap (m) the sweeps keep between the capsule and what it touches.
const SKIN: f32 = 0.005;
/// Sweeps per frame at most: enough to settle in a corner.
const MAX_SWEEPS: usize = 6;
/// Reach (m) below the feet in which a collider is the ground that carries the player.
const GROUND_REACH: f32 = 0.05;
/// A ground that moves further than this (m) in a frame was teleported: it does not carry.
const MAX_CARRY: f32 = 5.0;
/// Cosine of the steepest walkable slope, 46.5 degrees as in the movement scene.
const WALKABLE_NORMAL_Y: f32 = 0.688_35;
/// Fade (s) into a clip that names none, as in dcl-one's explorer.
const DEFAULT_TRANSITION: f32 = 0.2;
/// A longer fade (s) is a mistake of the scene.
const MAX_TRANSITION: f32 = 60.0;
/// Speed (m/s) under which the native controller counts as standing still.
const STILL_SPEED: f32 = 0.01;

/// What one sweep ran into.
struct SweepHit {
    normal: Vector3,
    /// Share of the motion that was left when it hit.
    remaining: f32,
}

/// Sweeps at `velocity` for `delta` seconds; each hit takes away the part of the velocity that
/// runs into the surface and the rest goes on for the time left.
fn slide(mut velocity: Vector3, delta: f32, mut sweep: impl FnMut(Vector3) -> Option<SweepHit>) {
    let mut time = delta;
    for _ in 0..MAX_SWEEPS {
        let motion = velocity * time;
        if motion.length_squared() < 1e-12 {
            return;
        }
        let Some(hit) = sweep(motion) else {
            return;
        };
        velocity -= hit.normal * velocity.dot(hit.normal).min(0.0);
        time *= hit.remaining.clamp(0.0, 1.0);
    }
}

/// Playback of the scene's clip: the avatar shows it and the scene reads it back as
/// `active_animation_state`.
#[derive(Default)]
struct AnimationClock {
    animation: Option<MovementAnimation>,
    /// Changes with every start.
    play: u32,
    time: f32,
    loops: u32,
    /// An emote covers the clip.
    held: bool,
}

impl AnimationClock {
    /// `fresh`: the request arrived in this frame, so its seek counts. `status` and `held` are the
    /// avatar's, as of the previous frame.
    fn advance(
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
    fn state(&self, status: SceneClipStatus) -> Option<AvatarAnimationState> {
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

fn usable_speed(speed: f32) -> f32 {
    if speed.is_finite() {
        speed
    } else {
        1.0
    }
}

fn usable_transition(seconds: Option<f32>) -> f32 {
    match seconds {
        Some(seconds) if (0.0..=MAX_TRANSITION).contains(&seconds) => seconds,
        Some(seconds) if seconds < 0.0 => 0.0,
        _ => DEFAULT_TRANSITION,
    }
}

/// Finds a scene's files by the path the scene writes.
#[derive(Default)]
struct ClipFinder {
    /// The last clip looked up: a scene names the same one for many frames.
    last: Option<(ContentMappingAndUrlRef, String, Option<String>)>,
    /// Paths already reported as missing.
    missing: HashSet<String>,
    /// The scene in control and the files it preloaded that were looked at.
    seen: (Option<SceneId>, HashSet<String>),
}

impl ClipFinder {
    fn hash_of(&mut self, content: &ContentMappingAndUrlRef, src: &str) -> Option<String> {
        if let Some((last_content, last_src, hash)) = &self.last {
            if last_src == src && Arc::ptr_eq(last_content, content) {
                return hash.clone();
            }
        }
        let hash = content.get_hash(src).cloned();
        if hash.is_none() {
            self.report_missing(src);
        }
        self.last = Some((content.clone(), src.to_string(), hash.clone()));
        hash
    }

    fn sounds(&mut self, content: &ContentMappingAndUrlRef, sounds: &[String]) -> Vec<String> {
        let (found, missing): (Vec<_>, Vec<_>) = sounds
            .iter()
            .partition(|sound| content.get_hash(sound).is_some());
        for sound in missing {
            self.report_missing(sound);
        }
        found.into_iter().cloned().collect()
    }

    /// The clips among the files that the scene in control preloaded (`AssetLoad`) since the last
    /// frame.
    fn upcoming(
        &mut self,
        controller: SceneId,
        assets: &AssetLoadState,
        content: &ContentMappingAndUrlRef,
    ) -> Vec<ClipSource> {
        if self.seen.0 != Some(controller) {
            self.seen = (Some(controller), HashSet::new());
        }
        let seen = &mut self.seen.1;
        assets
            .loaded_gltfs()
            .filter(|(_, hash, _)| !seen.contains(*hash))
            .collect::<Vec<_>>()
            .into_iter()
            .filter(|(_, hash, gltf)| seen.insert(hash.to_string()) && is_avatar_clip(gltf))
            .map(|(src, hash, _)| ClipSource {
                src: src.to_string(),
                hash: hash.to_string(),
                content: content.clone(),
            })
            .collect()
    }

    fn report_missing(&mut self, path: &str) {
        if self.missing.insert(path.to_string()) {
            tracing::warn!("AvatarMovement: the scene has no file {path}");
        }
    }
}

pub struct PlayerMovement {
    /// Off: scenes can neither drive the player nor read `AvatarMovementInfo`.
    pub enabled: bool,
    /// Seconds the player moves in the current frame.
    delta: f32,
    controller: Option<SceneId>,
    /// `DclPlayerMovement::teleports` as of the last frame.
    teleports: u32,
    /// The collider under the feet and where it was when the player last stood on it.
    ground: Option<(Gd<Node3D>, Transform3D)>,
    /// Yaw the ground gave the player since the current request arrived.
    carried_yaw: f32,
    clock: AnimationClock,
    clips: ClipFinder,
    /// The request applied last, by scene and `SceneMovement::request_id`.
    last_request: Option<(SceneId, u64)>,
    report: Gd<DclPlayerMovement>,
}

impl Default for PlayerMovement {
    fn default() -> Self {
        Self {
            enabled: false,
            delta: 0.0,
            controller: None,
            teleports: 0,
            ground: None,
            carried_yaw: 0.0,
            clock: Default::default(),
            clips: Default::default(),
            last_request: None,
            report: DclPlayerMovement::new_gd(),
        }
    }
}

impl PlayerMovement {
    pub fn start_frame(&mut self, delta: f32) {
        self.delta = bounded_step(delta);
    }

    /// Whether the world has the focus; None unless a scene moved the player in the last frame.
    pub fn driven_player_focused(&self) -> Option<bool> {
        self.controller?;
        Some(self.report.bind().world_focused)
    }

    /// Moves the player by what the ground under the feet moved since the last frame. Returns
    /// the yaw it turned.
    fn carry(&mut self, body: &mut Gd<CharacterBody3D>) -> f32 {
        let Some((ground, before)) = self.ground.take() else {
            return 0.0;
        };
        if !ground.is_instance_valid() || !ground.is_inside_tree() {
            return 0.0;
        }
        let now = ground.get_global_transform();
        if now == before {
            return 0.0;
        }
        let change = now * before.affine_inverse();
        let from = body.get_global_position();
        let moved = change * from - from;
        let yaw = change.basis.get_euler().y;
        if !moved.is_finite() || !yaw.is_finite() || moved.length() >= MAX_CARRY {
            return 0.0;
        }
        body.set_global_position(from + moved);
        // The camera hangs from the body, so the view turns with the platform too.
        body.rotate_y(yaw);
        yaw
    }

    /// Looks for the ground along `direction` and remembers it for the next `carry`.
    fn probe_ground(&mut self, body: &mut Gd<CharacterBody3D>, direction: Option<Vector3>) -> bool {
        let on_realm_floor = body.get_global_position().y <= SKIN;
        let hit = body
            .move_and_collide_ex(direction.unwrap_or(Vector3::DOWN) * GROUND_REACH)
            .test_only(true)
            .safe_margin(SKIN)
            .done();
        let Some(hit) = hit else {
            return on_realm_floor;
        };
        if direction.is_some() {
            self.ground = hit
                .get_collider()
                .and_then(|collider| collider.try_cast::<Node3D>().ok())
                .map(|collider| {
                    let transform = collider.get_global_transform();
                    (collider, transform)
                });
        }
        on_realm_floor || hit.get_normal().y >= WALKABLE_NORMAL_Y
    }

    /// Applies `request` to the player for this frame. `fresh`: it arrived in this frame.
    fn apply(
        &mut self,
        request: &MovementRequest,
        fresh: bool,
        body: &mut Gd<CharacterBody3D>,
        avatar: &mut Gd<Node3D>,
    ) -> MovementStep {
        if fresh {
            self.carried_yaw = 0.0;
        }
        self.carried_yaw += self.carry(body);

        // Without a velocity the sweep only takes the capsule out of what moved into it.
        push_out(body);
        let slide_from = body.get_global_position();
        slide(request.velocity, self.delta, |motion| sweep(body, motion));

        let mut to = body.get_global_position();
        if to.y < 0.0 {
            to.y = 0.0;
            body.set_global_position(to);
        }
        let moves = request.velocity != Vector3::ZERO && self.delta > 0.0;
        let grounded = self.probe_ground(body, request.ground_direction);

        avatar.set_global_position(to);
        avatar.set_rotation(Vector3::new(
            request.tilt_pitch,
            wrap_angle(request.yaw + self.carried_yaw),
            request.tilt_roll,
        ));

        let actual = (to - slide_from) / self.delta.max(f32::EPSILON);
        let mut report = self.report.bind_mut();
        report.velocity = if moves { actual } else { Vector3::ZERO };
        report.grounded = grounded;

        MovementStep {
            delta: self.delta,
            requested: moves.then_some(request.velocity),
            actual: moves.then_some(actual),
            ..Default::default()
        }
    }
}

fn bounded_step(delta: f32) -> f32 {
    delta.min(MAX_STEP)
}

/// The same angle within half a turn of zero, which is what comms and the avatar expect.
fn wrap_angle(angle: f32) -> f32 {
    use std::f32::consts::{PI, TAU};
    (angle + PI).rem_euclid(TAU) - PI
}

fn sweep(body: &mut Gd<CharacterBody3D>, motion: Vector3) -> Option<SweepHit> {
    let hit = body.move_and_collide_ex(motion).safe_margin(SKIN).done()?;
    Some(SweepHit {
        normal: hit.get_normal(),
        remaining: hit.get_remainder().length() / motion.length(),
    })
}

fn push_out(body: &mut Gd<CharacterBody3D>) {
    body.move_and_collide_ex(Vector3::ZERO)
        .safe_margin(SKIN)
        .done();
}

/// The scene that controls the player: the parcel the player stands in, else the global scene
/// that started last. `candidates` are the foreground scenes, `(id, is_parcel, start_order)`,
/// that wrote `AvatarMovement` in their latest update.
fn pick_controller(candidates: impl Iterator<Item = (SceneId, bool, u128)>) -> Option<SceneId> {
    candidates
        .max_by_key(|(_, is_parcel, started)| (*is_parcel, *started))
        .map(|(id, _, _)| id)
}

impl SceneManager {
    /// The part of `AvatarMovementInfo` shared by every scene; None while the component is off.
    pub(super) fn build_movement_frame(&self) -> Option<MovementFrame> {
        let movement = &self.player_movement;
        if !movement.enabled {
            return None;
        }
        Some(MovementFrame {
            step_time: movement.delta,
            controller: movement.controller,
            teleports: DclPlayerMovement::teleports(),
            locomotion: self
                .get_scene(&self.current_parcel_scene_id)
                .and_then(|scene| scene.movement.locomotion.clone()),
            input_modifier: active_input_modifier(),
            animation: movement.clock.state(movement.report.bind().clip_status),
            move_stick: self.input_state.move_stick,
        })
    }

    /// Lets the scene in control move the player this frame. Returns what to tell the player
    /// node, if anything.
    pub(super) fn drive_player(&mut self, foreground: &[SceneId]) -> Option<Gd<DclPlayerMovement>> {
        let was_driven = self.player_movement.controller.is_some();
        let teleports = DclPlayerMovement::teleports();
        if self.player_movement.teleports != teleports {
            self.player_movement.teleports = teleports;
            self.player_movement.ground = None;
        }
        self.player_movement.controller = self.find_controller(foreground);
        if !self.player_movement.enabled && !was_driven {
            return None;
        }

        let mut body = self
            .get_player_body_node()?
            .try_cast::<CharacterBody3D>()
            .ok()?;
        let mut avatar = self.get_player_avatar_node()?;

        let Some(controller) = self.player_movement.controller else {
            let velocity = body.get_real_velocity();
            self.record_step(
                foreground,
                &MovementStep {
                    delta: self.player_movement.delta,
                    actual: (velocity.length() > STILL_SPEED).then_some(velocity),
                    ..Default::default()
                },
            );
            return was_driven.then(|| self.release_player());
        };

        let scene = self.get_scene(&controller)?;
        let request = scene.movement.live_request()?.clone();
        let request_id = scene.movement.request_id;
        let content = scene.content_mapping.clone();
        let from_before_teleport =
            scene.movement.request_teleports != self.player_movement.teleports;

        let movement = &mut self.player_movement;
        let fresh = movement.last_request != Some((controller, request_id));
        movement.last_request = Some((controller, request_id));
        let mut step = if from_before_teleport {
            avatar.set_global_position(body.get_global_position());
            movement.report.bind_mut().velocity = Vector3::ZERO;
            MovementStep {
                delta: movement.delta,
                ..Default::default()
            }
        } else {
            movement.apply(&request, fresh, &mut body, &mut avatar)
        };

        // A file the scene does not have leaves the choice to the engine.
        let animation = request.animation.as_ref().and_then(|animation| {
            let hash = movement.clips.hash_of(&content, &animation.src)?;
            Some((animation, hash))
        });
        let (status, held) = {
            let report = movement.report.bind();
            (report.clip_status, report.animation_held)
        };
        movement.clock.advance(
            animation.as_ref().map(|(animation, _)| *animation),
            fresh,
            movement.delta,
            status,
            held,
        );
        let assets = self.scenes.get(&controller).map(|scene| &scene.asset_load);
        let upcoming = assets
            .map(|assets| movement.clips.upcoming(controller, assets, &content))
            .unwrap_or_default();
        let clip = animation.map(|(animation, hash)| SceneClip {
            source: ClipSource {
                src: animation.src.clone(),
                hash,
                content: content.clone(),
            },
            play: movement.clock.play,
            time: movement.clock.time,
            speed: usable_speed(animation.speed),
            looping: animation.r#loop,
            idle: animation.idle,
            transition: usable_transition(animation.transition_seconds),
            sounds: movement.clips.sounds(&content, &animation.sounds),
        });
        {
            let mut report = movement.report.bind_mut();
            report.driven = true;
            report.controller_scene_id = controller.0;
            report.delta = movement.delta;
            report.clip = clip;
            report.upcoming_clips.extend(upcoming);
        }

        // The controlling scene adds the pushes to its velocity: the engine only reports them.
        if let Some(parcel) = self.scenes.get_mut(&self.current_parcel_scene_id) {
            step.force = parcel.active_external_force;
            step.impulse = parcel
                .pending_impulses
                .drain(..)
                .fold(Vector3::ZERO, |sum, impulse| sum + impulse);
        }
        self.record_step(foreground, &step);
        Some(self.player_movement.report.clone())
    }

    fn release_player(&mut self) -> Gd<DclPlayerMovement> {
        let movement = &mut self.player_movement;
        movement.ground = None;
        movement.clock.animation = None;
        {
            let mut report = movement.report.bind_mut();
            report.driven = false;
            report.clip = None;
            report.clip_status = SceneClipStatus::None;
        }
        movement.report.clone()
    }

    fn find_controller(&self, foreground: &[SceneId]) -> Option<SceneId> {
        if !self.player_movement.enabled {
            return None;
        }
        pick_controller(foreground.iter().filter_map(|id| {
            let scene = self.get_scene(id)?;
            scene.movement.live_request()?;
            let started = scene
                .start_time
                .saturating_duration_since(self.begin_time)
                .as_micros();
            Some((*id, matches!(scene.scene_type, SceneType::Parcel), started))
        }))
    }

    fn record_step(&mut self, foreground: &[SceneId], step: &MovementStep) {
        for id in foreground {
            if let Some(scene) = self.scenes.get_mut(id) {
                scene.movement.record(step);
            }
        }
    }
}

fn active_input_modifier() -> Option<PbInputModifier> {
    let global = DclGlobal::try_singleton()?;
    let global = global.bind();
    let set = |disabled: bool| disabled.then_some(true);
    let standard = StandardInput {
        disable_all: set(global.input_modifier_disable_all),
        disable_walk: set(global.input_modifier_disable_walk),
        disable_jog: set(global.input_modifier_disable_jog),
        disable_run: set(global.input_modifier_disable_run),
        disable_jump: set(global.input_modifier_disable_jump),
        disable_emote: set(global.input_modifier_disable_emote),
        disable_double_jump: set(global.input_modifier_disable_double_jump),
        disable_gliding: set(global.input_modifier_disable_gliding),
    };
    (standard != StandardInput::default()).then_some(PbInputModifier {
        mode: Some(Mode::Standard(standard)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::content::content_mapping::ContentMappingAndUrl;

    /// A sweep against planes `(normal, distance from the origin)`, moving `at`.
    fn sweep_planes(
        at: &mut Vector3,
        planes: &[(Vector3, f32)],
        motion: Vector3,
    ) -> Option<SweepHit> {
        let nearest = planes
            .iter()
            .filter(|(normal, _)| motion.dot(*normal) < -1e-9)
            .map(|(normal, distance)| {
                let gap = at.dot(*normal) - distance;
                ((gap / -motion.dot(*normal)).max(0.0), *normal)
            })
            .min_by(|a, b| a.0.total_cmp(&b.0));
        match nearest {
            Some((share, normal)) if share < 1.0 => {
                *at += motion * share;
                Some(SweepHit {
                    normal,
                    remaining: 1.0 - share,
                })
            }
            _ => {
                *at += motion;
                None
            }
        }
    }

    fn slide_from_origin(velocity: Vector3, planes: &[(Vector3, f32)]) -> Vector3 {
        let mut at = Vector3::ZERO;
        slide(velocity, 1.0, |motion| {
            sweep_planes(&mut at, planes, motion)
        });
        at
    }

    fn close(a: Vector3, b: Vector3) -> bool {
        (a - b).length() < 1e-4
    }

    #[test]
    fn nothing_in_the_way_moves_the_whole_velocity() {
        let end = slide_from_origin(Vector3::new(1.0, 2.0, 3.0), &[]);
        assert!(close(end, Vector3::new(1.0, 2.0, 3.0)));
    }

    #[test]
    fn a_wall_takes_only_the_speed_into_it() {
        // a wall one meter ahead, facing back at the player
        let wall = (Vector3::new(-1.0, 0.0, 0.0), -1.0);
        let end = slide_from_origin(Vector3::new(4.0, 0.0, 2.0), &[wall]);
        assert!(close(end, Vector3::new(1.0, 0.0, 2.0)));
    }

    #[test]
    fn a_corner_stops_the_player() {
        let walls = [
            (Vector3::new(-1.0, 0.0, 0.0), -1.0),
            (Vector3::new(0.0, 0.0, -1.0), -1.0),
        ];
        let end = slide_from_origin(Vector3::new(4.0, 0.0, 3.0), &walls);
        assert!(close(end, Vector3::new(1.0, 0.0, 1.0)));
    }

    #[test]
    fn a_wedge_that_cannot_be_left_ends_after_a_few_sweeps() {
        let mut sweeps = 0;
        slide(Vector3::new(1.0, 0.0, 0.0), 1.0, |_| {
            sweeps += 1;
            // two faces that keep sending the motion into each other
            let side = if sweeps % 2 == 0 { 1.0 } else { -1.0 };
            Some(SweepHit {
                normal: Vector3::new(-0.6, 0.0, 0.8 * side),
                remaining: 1.0,
            })
        });
        assert!(sweeps <= MAX_SWEEPS);
    }

    #[test]
    fn a_long_hitch_moves_the_player_a_bounded_step() {
        assert_eq!(bounded_step(1.0 / 18.0), 1.0 / 18.0);
        assert_eq!(bounded_step(2.0), MAX_STEP);
    }

    #[test]
    fn angles_are_within_half_a_turn() {
        for (degrees, wrapped) in [(-310.0, 50.0), (50.0, 50.0), (270.0, -90.0), (720.0, 0.0)] {
            let angle = wrap_angle(f32::to_radians(degrees));
            assert!((angle.to_degrees() - wrapped).abs() < 1e-3);
        }
    }

    #[test]
    fn the_parcel_beats_global_scenes_and_the_newest_global_wins() {
        let parcel = (SceneId(1), true, 10);
        let old = (SceneId(2), false, 20);
        let new = (SceneId(3), false, 30);
        assert_eq!(
            pick_controller([new, parcel, old].into_iter()),
            Some(SceneId(1))
        );
        assert_eq!(pick_controller([new, old].into_iter()), Some(SceneId(3)));
        assert_eq!(pick_controller(std::iter::empty()), None);
    }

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

    #[test]
    fn a_file_the_scene_lacks_plays_nothing() {
        let content = ContentMappingAndUrlRef::new(
            ContentMappingAndUrl::default().with_entry("assets/Swim.glb", Some("swim-hash")),
        );
        let mut clips = ClipFinder::default();
        assert_eq!(
            clips.hash_of(&content, "assets/swim.GLB").as_deref(),
            Some("swim-hash")
        );
        assert_eq!(clips.hash_of(&content, "Walk.glb"), None);
        let sounds = ["step.wav".to_string(), "assets/swim.glb".to_string()];
        assert_eq!(clips.sounds(&content, &sounds), ["assets/swim.glb"]);
        assert_eq!(clips.missing.len(), 2);
    }
}
