//! `AvatarMovement` (scene → engine) and `AvatarMovementInfo` (engine → scene), both on the
//! PLAYER entity. A scene that writes `AvatarMovement` in every update drives the player with
//! it; `player_movement.rs` picks that scene and applies the velocity.

use godot::builtin::{Vector2, Vector3};

use crate::{
    dcl::{
        components::{
            proto_components::{
                common::{Vector2 as ProtoVector2, Vector3 as ProtoVector3},
                sdk::components::{
                    AvatarAnimationState, MovementAnimation, PbAvatarLocomotionSettings,
                    PbAvatarMovement, PbAvatarMovementInfo, PbInputModifier,
                },
            },
            SceneComponentId, SceneEntityId,
        },
        crdt::{
            last_write_wins::LastWriteWinsComponentOperation, SceneCrdtState,
            SceneCrdtStateProtoComponents,
        },
        SceneId,
    },
    scene_runner::scene::Scene,
};

/// Cap (m/s) on the velocity a scene can ask for, on the horizontal and vertical speeds apart.
pub const MAX_REQUESTED_SPEED: f32 = 50.0;
/// Rendered seconds without an update after which a scene lets go of the player: its last
/// velocity would go on, without gravity, until the scene is killed.
const MAX_SILENCE: f32 = 0.5;
/// Bound on each component of a push reported to scenes.
const MAX_PUSH: f32 = 1e6;

/// `AvatarMovement` in Godot axes and radians.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct MovementRequest {
    pub velocity: Vector3,
    pub yaw: f32,
    /// Render-only lean, on top of `yaw`.
    pub tilt_pitch: f32,
    pub tilt_roll: f32,
    pub ground_direction: Option<Vector3>,
    pub animation: Option<MovementAnimation>,
}

impl From<&PbAvatarMovement> for MovementRequest {
    fn from(value: &PbAvatarMovement) -> Self {
        let radians = |degrees: f32| finite_or_zero(degrees).to_radians();
        Self {
            velocity: value
                .velocity
                .as_ref()
                .map(|v| cap_velocity(to_godot(v)))
                .unwrap_or(Vector3::ZERO),
            yaw: radians(value.orientation),
            tilt_pitch: radians(value.tilt_pitch.unwrap_or_default()),
            tilt_roll: radians(value.tilt_roll.unwrap_or_default()),
            ground_direction: value
                .ground_direction
                .as_ref()
                .map(to_godot)
                .filter(|v| v.is_finite())
                .and_then(|v| v.try_normalized()),
            animation: value.animation.clone(),
        }
    }
}

/// What the engine did with the player since this scene's previous reply.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct MovementPeriod {
    time: f32,
    requested: Option<Vector3>,
    actual: Option<Vector3>,
    impulse: Vector3,
    /// Force integrated over the period.
    force_time: Vector3,
}

/// One rendered frame of player movement, in Godot axes.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct MovementStep {
    pub delta: f32,
    /// None when no scene velocity was applied.
    pub requested: Option<Vector3>,
    pub actual: Option<Vector3>,
    pub impulse: Vector3,
    pub force: Vector3,
}

impl MovementPeriod {
    pub fn record(&mut self, step: &MovementStep) {
        self.time += step.delta;
        self.requested = step.requested;
        self.actual = step.actual;
        self.impulse += finite_push(step.impulse);
        self.force_time += finite_push(step.force) * step.delta;
    }
}

/// Movement state of one scene.
#[derive(Default)]
pub struct SceneMovement {
    /// Written by the scene's latest update; None when that update left the component alone.
    pub request: Option<MovementRequest>,
    /// Changes with every update of the scene.
    pub request_id: u64,
    /// Teleports the scene knew of when it made `request`.
    pub request_teleports: u32,
    replied_teleports: u32,
    /// Rendered seconds since the scene's latest update.
    silence: f32,
    period: MovementPeriod,
    /// The scene's own `AvatarLocomotionSettings`, reported back in the info.
    pub locomotion: Option<PbAvatarLocomotionSettings>,
}

impl SceneMovement {
    /// The request that can drive the player, if the scene still answers.
    pub fn live_request(&self) -> Option<&MovementRequest> {
        self.request
            .as_ref()
            .filter(|_| self.silence <= MAX_SILENCE)
    }

    pub fn record(&mut self, step: &MovementStep) {
        self.silence += step.delta;
        self.period.record(step);
    }
}

/// The part of `AvatarMovementInfo` every scene shares in a frame.
#[derive(Debug, Clone, Default)]
pub struct MovementFrame {
    pub step_time: f32,
    pub controller: Option<SceneId>,
    pub teleports: u32,
    pub locomotion: Option<PbAvatarLocomotionSettings>,
    pub input_modifier: Option<PbInputModifier>,
    pub animation: Option<AvatarAnimationState>,
    /// See `InputState::move_stick`.
    pub move_stick: Option<Vector2>,
}

/// Reads the `AvatarMovement` of the output being applied.
pub fn update_avatar_movement(scene: &mut Scene, crdt_state: &SceneCrdtState) {
    let written = scene
        .current_dirty
        .lww_components
        .get(&SceneComponentId::AVATAR_MOVEMENT)
        .is_some_and(|entities| entities.contains(&SceneEntityId::PLAYER));

    scene.movement.request = written
        .then(|| {
            SceneCrdtStateProtoComponents::get_avatar_movement(crdt_state)
                .get(&SceneEntityId::PLAYER)
                .and_then(|entry| entry.value.as_ref())
                .map(MovementRequest::from)
        })
        .flatten();
    scene.movement.request_id += 1;
    scene.movement.silence = 0.0;
    scene.movement.request_teleports = scene.movement.replied_teleports;
}

/// Puts `AvatarMovementInfo` in the reply being built and starts a new period.
pub fn write_avatar_movement_info(
    scene: &mut Scene,
    crdt_state: &mut SceneCrdtState,
    frame: &MovementFrame,
) {
    let period = std::mem::take(&mut scene.movement.period);
    scene.movement.replied_teleports = frame.teleports;
    let info = movement_info(&period, frame, scene.scene_id);
    SceneCrdtStateProtoComponents::get_avatar_movement_info_mut(crdt_state)
        .put(SceneEntityId::PLAYER, Some(info));
}

fn movement_info(
    period: &MovementPeriod,
    frame: &MovementFrame,
    scene_id: SceneId,
) -> PbAvatarMovementInfo {
    let pushed = |push: Vector3| (push != Vector3::ZERO).then(|| to_proto(push));
    PbAvatarMovementInfo {
        step_time: frame.step_time,
        previous_step_time: period.time,
        requested_velocity: period.requested.map(to_proto),
        actual_velocity: period.actual.map(to_proto),
        external_velocity: Some(to_proto(period.impulse + period.force_time)),
        active_avatar_locomotion_settings: frame.locomotion.clone(),
        active_input_modifier: frame.input_modifier.clone(),
        walk_target: None,
        walk_threshold: None,
        active_animation_state: frame.animation.clone(),
        legacy_impulse: pushed(period.impulse),
        legacy_force: (period.time > 0.0)
            .then(|| pushed(period.force_time / period.time))
            .flatten(),
        physics_impulse: None,
        physics_force: None,
        collider_velocity: None,
        controlled: frame.controller == Some(scene_id),
        move_stick: frame.move_stick.map(|stick| ProtoVector2 {
            x: stick.x,
            y: stick.y,
        }),
    }
}

/// Zero when not finite; the horizontal and the vertical speed are capped apart, so a fast run
/// does not slow a fall.
fn cap_velocity(velocity: Vector3) -> Vector3 {
    if !velocity.is_finite() {
        return Vector3::ZERO;
    }
    let horizontal = Vector3::new(velocity.x, 0.0, velocity.z);
    let speed = horizontal.length();
    let scale = if speed > MAX_REQUESTED_SPEED {
        MAX_REQUESTED_SPEED / speed
    } else {
        1.0
    };
    Vector3::new(
        velocity.x * scale,
        velocity.y.clamp(-MAX_REQUESTED_SPEED, MAX_REQUESTED_SPEED),
        velocity.z * scale,
    )
}

fn finite_push(push: Vector3) -> Vector3 {
    if !push.is_finite() {
        return Vector3::ZERO;
    }
    Vector3::new(
        push.x.clamp(-MAX_PUSH, MAX_PUSH),
        push.y.clamp(-MAX_PUSH, MAX_PUSH),
        push.z.clamp(-MAX_PUSH, MAX_PUSH),
    )
}

fn finite_or_zero(value: f32) -> f32 {
    if value.is_finite() {
        value
    } else {
        0.0
    }
}

fn to_godot(v: &ProtoVector3) -> Vector3 {
    Vector3::new(v.x, v.y, -v.z)
}

fn to_proto(v: Vector3) -> ProtoVector3 {
    ProtoVector3 {
        x: v.x,
        y: v.y,
        z: -v.z,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: Vector3, b: Vector3) -> bool {
        (a - b).length() < 1e-4
    }

    fn movement(x: f32, y: f32, z: f32) -> PbAvatarMovement {
        PbAvatarMovement {
            velocity: Some(ProtoVector3 { x, y, z }),
            ..Default::default()
        }
    }

    #[test]
    fn a_scene_that_stops_answering_lets_go_until_it_answers_again() {
        let mut movement = SceneMovement {
            request: Some(MovementRequest::default()),
            ..Default::default()
        };
        let frame = MovementStep {
            delta: 0.2,
            ..Default::default()
        };
        movement.record(&frame);
        movement.record(&frame);
        assert!(movement.live_request().is_some());
        movement.record(&frame);
        assert!(movement.live_request().is_none());
        movement.silence = 0.0;
        assert!(movement.live_request().is_some());
    }

    #[test]
    fn a_request_is_in_godot_axes_and_radians() {
        let request = MovementRequest::from(&PbAvatarMovement {
            orientation: 90.0,
            tilt_roll: Some(-180.0),
            ground_direction: Some(ProtoVector3 {
                x: 0.0,
                y: -2.0,
                z: 0.0,
            }),
            ..movement(1.0, 2.0, 3.0)
        });
        assert_eq!(request.velocity, Vector3::new(1.0, 2.0, -3.0));
        assert!((request.yaw - std::f32::consts::FRAC_PI_2).abs() < 1e-6);
        assert!((request.tilt_roll + std::f32::consts::PI).abs() < 1e-6);
        assert_eq!(request.ground_direction, Some(Vector3::DOWN));
    }

    #[test]
    fn a_non_finite_request_does_not_move_the_player() {
        let request = MovementRequest::from(&PbAvatarMovement {
            orientation: f32::NAN,
            tilt_pitch: Some(f32::INFINITY),
            ground_direction: Some(ProtoVector3::default()),
            ..movement(f32::NAN, 5.0, 0.0)
        });
        assert_eq!(request, MovementRequest::default());
    }

    #[test]
    fn horizontal_and_vertical_speeds_are_capped_apart() {
        let velocity = MovementRequest::from(&movement(300.0, -80.0, 400.0)).velocity;
        assert!(close(velocity, Vector3::new(30.0, -50.0, -40.0)));
        let within = MovementRequest::from(&movement(30.0, 20.0, 0.0)).velocity;
        assert_eq!(within, Vector3::new(30.0, 20.0, 0.0));
    }

    #[test]
    fn a_period_sums_time_and_pushes_and_keeps_the_latest_velocities() {
        let mut period = MovementPeriod::default();
        period.record(&MovementStep {
            delta: 0.01,
            requested: Some(Vector3::new(1.0, 0.0, 0.0)),
            actual: Some(Vector3::new(1.0, 0.0, 0.0)),
            impulse: Vector3::new(0.0, 5.0, 0.0),
            force: Vector3::new(0.0, 0.0, 10.0),
        });
        period.record(&MovementStep {
            delta: 0.03,
            requested: Some(Vector3::new(0.0, 0.0, 2.0)),
            actual: Some(Vector3::new(0.0, 0.0, 1.0)),
            impulse: Vector3::new(0.0, 1.0, 0.0),
            force: Vector3::ZERO,
        });

        let frame = MovementFrame {
            step_time: 0.02,
            controller: Some(SceneId(7)),
            ..Default::default()
        };
        let info = movement_info(&period, &frame, SceneId(7));
        assert!(info.controlled);
        assert_eq!(info.step_time, 0.02);
        assert!((info.previous_step_time - 0.04).abs() < 1e-6);
        // scene axes: z is negated
        assert_eq!(info.requested_velocity.unwrap().z, -2.0);
        assert_eq!(info.actual_velocity.unwrap().z, -1.0);
        assert_eq!(info.legacy_impulse.unwrap().y, 6.0);
        // 10 for a quarter of the period
        assert!((info.legacy_force.unwrap().z + 2.5).abs() < 1e-4);
        let external = info.external_velocity.unwrap();
        assert_eq!(external.y, 6.0);
        assert!((external.z + 0.1).abs() < 1e-5);
    }

    #[test]
    fn a_frame_without_scene_velocity_reports_none() {
        let info = movement_info(
            &MovementPeriod::default(),
            &MovementFrame::default(),
            SceneId(7),
        );
        assert!(!info.controlled);
        assert_eq!(info.requested_velocity, None);
        assert_eq!(info.actual_velocity, None);
        assert_eq!(info.legacy_impulse, None);
        assert_eq!(info.legacy_force, None);
    }

    #[test]
    fn a_non_finite_push_is_dropped() {
        let mut period = MovementPeriod::default();
        period.record(&MovementStep {
            delta: 0.01,
            impulse: Vector3::new(f32::NAN, 1.0, 0.0),
            force: Vector3::new(f32::INFINITY, 0.0, 0.0),
            ..Default::default()
        });
        assert_eq!(period.impulse, Vector3::ZERO);
        assert_eq!(period.force_time, Vector3::ZERO);
    }
}
