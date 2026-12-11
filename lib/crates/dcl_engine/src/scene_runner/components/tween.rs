use std::time::Duration;

use godot::{
    builtin::Basis,
    classes::{BaseMaterial3D, MeshInstance3D, Node3D},
    prelude::*,
};

use crate::{
    dcl::{
        components::{
            proto_components::sdk::components::{
                pb_tween::Mode, EasingFunction, PbTween, PbTweenSequence, PbTweenState,
                TextureMovementType, TweenLoop, TweenStateStatus,
            },
            transform_and_parent::DclTransformAndParent,
            SceneComponentId,
        },
        crdt::{
            last_write_wins::LastWriteWinsComponentOperation, InsertIfNotExists, SceneCrdtState,
            SceneCrdtStateProtoComponents,
        },
    },
    godot_classes::dcl_gltf_container::DclGltfContainer,
    scene_runner::{
        components::material::dcl_uv_offset_y,
        scene::{Scene, TextureAnimation},
    },
};

pub struct Tween {
    /// The scene's `Tween`; with a sequence, the step being played can be another one.
    pub data: PbTween,
    /// When the step being played started.
    pub start_time: std::time::Instant,
    pub paused_time: Option<std::time::Instant>,
    pub playing: Option<bool>,
    /// Last update time for delta time calculation (used by continuous modes)
    pub last_update: std::time::Instant,
    /// Last `TweenStateStatus` emitted to the CRDT recv path. Used to skip
    /// per-frame `put()` calls when the state hasn't transitioned — SDK7
    /// userland reads `TweenState` only at start/pause/completion (it polls
    /// `state`, not `current_time` mid-flight). Skipping the redundant put
    /// removes ~50 % of all `dirty_lww_entries/frame` in GP (measured
    /// 2026-05-06: TweenState=135/frame, ≈51 % of recv pressure).
    pub last_emitted_state: Option<i32>,
    /// `MoveRotateScale` endpoints with omitted fields filled from the entity's
    /// transform when the tween (re)starts; cleared on reset so they are re-resolved.
    resolved_move_rotate_scale: Option<ResolvedMoveRotateScale>,
    /// The entity's `TweenSequence`, when the explorer plays it (`native_tween_sequence`).
    sequence: Option<TweenSequenceRun>,
}

#[derive(Clone, Copy)]
struct ResolvedMoveRotateScale {
    position: (Vector3, Vector3),
    rotation: (Quaternion, Quaternion),
    scale: (Vector3, Vector3),
}

impl Tween {
    fn current_step(&self) -> &PbTween {
        match &self.sequence {
            Some(run) if run.index > 0 => &run.def.sequence[run.index - 1],
            _ => &self.data,
        }
    }
}

/// Step 0 is the scene's `Tween`, step `i` is `def.sequence[i - 1]`.
struct TweenSequenceRun {
    def: PbTweenSequence,
    index: usize,
    /// `TL_YOYO` on its way back: each step plays from its end to its start.
    reversed: bool,
    /// Per step, so a step played backwards reuses the endpoints it resolved going forward.
    resolved: Vec<Option<ResolvedMoveRotateScale>>,
}

impl TweenSequenceRun {
    fn new(def: PbTweenSequence) -> Self {
        let resolved = vec![None; def.sequence.len() + 1];
        Self {
            def,
            index: 0,
            reversed: false,
            resolved,
        }
    }

    fn rewind(&mut self) {
        self.index = 0;
        self.reversed = false;
        self.resolved.fill(None);
    }

    /// Moves to the next step; false once a sequence without a loop has played its last one.
    fn advance(&mut self) -> bool {
        if self.reversed {
            if self.index > 0 {
                self.index -= 1;
                return true;
            }
            self.reversed = false;
        } else if self.index < self.def.sequence.len() {
            self.index += 1;
        } else {
            match self.def.r#loop.and_then(TweenLoop::from_i32) {
                Some(TweenLoop::TlRestart) => self.index = 0,
                Some(TweenLoop::TlYoyo) => {
                    self.reversed = true;
                    return true;
                }
                None => return false,
            }
        }
        // A step played forward resolves omitted `MoveRotateScale` endpoints again.
        self.resolved[self.index] = None;
        true
    }
}

fn get_ease_fn(ease_type: EasingFunction) -> fn(f32) -> f32 {
    match ease_type {
        EasingFunction::EfLinear => simple_easing::linear,
        EasingFunction::EfEaseinquad => simple_easing::quad_in,
        EasingFunction::EfEaseoutquad => simple_easing::quad_out,
        EasingFunction::EfEasequad => simple_easing::quad_in_out,
        EasingFunction::EfEaseinsine => simple_easing::sine_in,
        EasingFunction::EfEaseoutsine => simple_easing::sine_out,
        EasingFunction::EfEasesine => simple_easing::sine_in_out,
        EasingFunction::EfEaseinexpo => simple_easing::expo_in,
        EasingFunction::EfEaseoutexpo => simple_easing::expo_out,
        EasingFunction::EfEaseexpo => simple_easing::expo_in_out,
        EasingFunction::EfEaseinelastic => simple_easing::elastic_in,
        EasingFunction::EfEaseoutelastic => simple_easing::elastic_out,
        EasingFunction::EfEaseelastic => simple_easing::elastic_in_out,
        EasingFunction::EfEaseinbounce => simple_easing::bounce_in,
        EasingFunction::EfEaseoutbounce => simple_easing::bounce_out,
        EasingFunction::EfEasebounce => simple_easing::bounce_in_out,
        EasingFunction::EfEaseincubic => simple_easing::cubic_in,
        EasingFunction::EfEaseoutcubic => simple_easing::cubic_out,
        EasingFunction::EfEasecubic => simple_easing::cubic_in_out,
        EasingFunction::EfEaseinquart => simple_easing::quart_in,
        EasingFunction::EfEaseoutquart => simple_easing::quart_out,
        EasingFunction::EfEasequart => simple_easing::quart_in_out,
        EasingFunction::EfEaseinquint => simple_easing::quint_in,
        EasingFunction::EfEaseoutquint => simple_easing::quint_out,
        EasingFunction::EfEasequint => simple_easing::quint_in_out,
        EasingFunction::EfEaseincirc => simple_easing::circ_in,
        EasingFunction::EfEaseoutcirc => simple_easing::circ_out,
        EasingFunction::EfEasecirc => simple_easing::circ_in_out,
        EasingFunction::EfEaseinback => simple_easing::back_in,
        EasingFunction::EfEaseoutback => simple_easing::back_out,
        EasingFunction::EfEaseback => simple_easing::back_in_out,
    }
}

/// Normalizes a quaternion, guarding against a degenerate (zero-length) one:
/// `normalized()` on a zero quaternion yields NaN, which would corrupt the transform.
fn normalize_or_identity(q: godot::builtin::Quaternion) -> godot::builtin::Quaternion {
    if q.length_squared() > 1e-9 {
        q.normalized()
    } else {
        godot::builtin::Quaternion::new(0.0, 0.0, 0.0, 1.0)
    }
}

/// Apply UV offset and scale to a single MeshInstance3D
fn apply_uv_to_mesh(mesh: &mut Gd<MeshInstance3D>, tex_anim: &TextureAnimation) {
    let surface_count = mesh.get_surface_override_material_count();
    for surface_idx in 0..surface_count {
        // Get the active material (override or mesh resource material)
        if let Some(material) = mesh.get_active_material(surface_idx) {
            if let Ok(mut base_material) = material.try_cast::<BaseMaterial3D>() {
                base_material.set_uv1_offset(Vector3::new(
                    tex_anim.uv_offset.x,
                    dcl_uv_offset_y(tex_anim.uv_scale.y, tex_anim.uv_offset.y),
                    0.0,
                ));
                base_material.set_uv1_scale(Vector3::new(
                    tex_anim.uv_scale.x,
                    tex_anim.uv_scale.y,
                    1.0,
                ));
            }
        }
    }
}

/// Recursively find all MeshInstance3D nodes in a tree and apply UV animation
fn apply_uv_to_tree(node: &Gd<Node3D>, tex_anim: &TextureAnimation) {
    // Check if this node is a MeshInstance3D
    if let Ok(mut mesh) = node.clone().try_cast::<MeshInstance3D>() {
        apply_uv_to_mesh(&mut mesh, tex_anim);
    }

    // Recursively check children
    for i in 0..node.get_child_count() {
        if let Some(child) = node.get_child(i) {
            if let Ok(child_3d) = child.try_cast::<Node3D>() {
                apply_uv_to_tree(&child_3d, tex_anim);
            }
        }
    }
}

/// Apply UV animation to all meshes of an entity (both DCL primitives and GLTF models)
fn apply_texture_animation_to_entity(
    scene: &Scene,
    entity: &crate::dcl::components::SceneEntityId,
    tex_anim: &TextureAnimation,
) {
    let Some(godot_entity_node) = scene.godot_dcl_scene.get_godot_entity_node(entity) else {
        return;
    };

    let Some(base_3d) = &godot_entity_node.base_3d else {
        return;
    };

    // Try DCL primitive (MeshRenderer child)
    if let Some(mut mesh_renderer) = base_3d.try_get_node_as::<MeshInstance3D>("MeshRenderer") {
        apply_uv_to_mesh(&mut mesh_renderer, tex_anim);
    }

    // Try GLTF container
    if let Some(gltf_container) = base_3d.try_get_node_as::<DclGltfContainer>("GltfContainer") {
        if let Some(gltf_root) = gltf_container.bind().get_gltf_resource() {
            apply_uv_to_tree(&gltf_root, tex_anim);
        }
    }
}

pub fn update_tween(scene: &mut Scene, crdt_state: &mut SceneCrdtState) {
    let dirty_lww_components = &scene.current_dirty.lww_components;
    let tween_component = SceneCrdtStateProtoComponents::get_tween(crdt_state);
    let tween_sequence_component = SceneCrdtStateProtoComponents::get_tween_sequence(crdt_state);
    let tween_dirty = dirty_lww_components.get(&SceneComponentId::TWEEN);
    let tween_sequence_dirty = dirty_lww_components.get(&SceneComponentId::TWEEN_SEQUENCE);
    let native_sequence = (tween_dirty.is_some() || tween_sequence_dirty.is_some())
        && scene.scene_entity_definition.native_tween_sequence();
    let sequence_of = |entity| -> Option<PbTweenSequence> {
        if !native_sequence {
            return None;
        }
        tween_sequence_component.get(entity)?.value.clone()
    };

    let now = std::time::Instant::now();

    let mut tweens_to_delete = Vec::new();
    let mut texture_animations_to_apply = Vec::new();

    if let Some(tween_dirty) = tween_dirty {
        for entity in tween_dirty {
            let new_value = tween_component.get(entity);

            let Some(new_value) = new_value else {
                continue; // no value, continue
            };

            let new_value = new_value.value.clone();

            let existing = scene.tweens.get_mut(entity);

            if new_value.is_none() {
                // tween gets deleted
                if existing.is_some() {
                    tweens_to_delete.push(entity);
                }
            } else if let Some(new_value) = new_value {
                let offset_time_ms = new_value.duration * new_value.current_time();
                let offset_time = std::time::Duration::from_millis(offset_time_ms as u64);

                if let Some(existing_tween) = existing {
                    // update tween

                    if existing_tween.data.playing != new_value.playing
                        && new_value.playing != Some(false)
                    {
                        if let Some(paused_time) = existing_tween.paused_time {
                            // resume tween
                            existing_tween.start_time += now - paused_time;
                            existing_tween.paused_time = None;
                            existing_tween.playing = Some(true);
                        }
                    }

                    // reset tween when the mode changes, or we have a new current time
                    let reset_tween = existing_tween.data.mode != new_value.mode
                        || new_value.current_time.is_some();
                    if reset_tween {
                        existing_tween.start_time = now - offset_time;
                        // Force re-emission of TweenState on the next tick.
                        // The "emit only on state transition" optimization
                        // below keys off `last_emitted_state` — without
                        // clearing it on reset, a tween that just finished
                        // (last_emitted_state = TsCompleted) and is then
                        // restarted with a new mode/current_time would stay
                        // observed as TsCompleted in the CRDT until it
                        // completes again, breaking SDK consumers that
                        // re-arm the same entity.
                        existing_tween.last_emitted_state = None;
                        existing_tween.resolved_move_rotate_scale = None;
                        if let Some(run) = &mut existing_tween.sequence {
                            run.rewind();
                        }
                    }

                    // copy new tween values
                    existing_tween.data.current_time = new_value.current_time;
                    existing_tween.data.mode = new_value.mode;
                    existing_tween.data.duration = new_value.duration;
                    existing_tween.data.easing_function = new_value.easing_function;
                    existing_tween.data.playing = new_value.playing;
                } else {
                    // new tween
                    let paused_time = if new_value.playing == Some(false) {
                        Some(now)
                    } else {
                        None
                    };

                    scene.tweens.insert(
                        *entity,
                        Tween {
                            data: new_value,
                            start_time: now - offset_time,
                            paused_time,
                            playing: None,
                            last_update: now,
                            last_emitted_state: None,
                            resolved_move_rotate_scale: None,
                            sequence: sequence_of(entity).map(TweenSequenceRun::new),
                        },
                    );
                };
            }
        }
    }

    if let Some(tween_sequence_dirty) = tween_sequence_dirty.filter(|_| native_sequence) {
        for entity in tween_sequence_dirty {
            let Some(tween) = scene.tweens.get_mut(entity) else {
                continue;
            };
            let new_sequence = sequence_of(entity);
            if tween.sequence.as_ref().map(|run| &run.def) == new_sequence.as_ref() {
                continue;
            }
            // Like Unity, a new, changed or removed sequence plays the scene's `Tween` from its start.
            tween.sequence = new_sequence.map(TweenSequenceRun::new);
            tween.start_time = now;
            tween.last_emitted_state = None;
            tween.resolved_move_rotate_scale = None;
        }
    }

    for entity in tweens_to_delete {
        scene.tweens.remove(entity);
        // Also clean up any texture animation state
        scene.texture_animations.remove(entity);

        // update tween state
        SceneCrdtStateProtoComponents::get_tween_state_mut(crdt_state).put(*entity, None);
    }

    for (entity, tween) in &mut scene.tweens {
        if tween.playing == Some(false) {
            continue;
        }

        let mut current_tween_state: TweenStateStatus = TweenStateStatus::TsActive;
        let delta_time = now.duration_since(tween.last_update).as_secs_f32();

        // A frame can cross several steps of a sequence; the bound (a full yoyo cycle) keeps
        // a looping sequence of zero-length steps from spinning here forever.
        let mut advances_left = tween
            .sequence
            .as_ref()
            .map_or(1, |run| 2 * run.def.sequence.len() + 3);
        let progress = loop {
            let step = tween.current_step();
            // Continuous modes move by delta_time and never complete.
            if matches!(
                step.mode,
                Some(
                    Mode::RotateContinuous(_)
                        | Mode::MoveContinuous(_)
                        | Mode::TextureMoveContinuous(_)
                )
            ) {
                break 0.0;
            }
            let duration = Duration::from_millis(step.duration as u64);
            let elapsed_time = now - tween.start_time;
            if elapsed_time < duration {
                break elapsed_time.as_millis() as f32 / step.duration;
            }
            if advances_left == 0 {
                break 1.0;
            }
            advances_left -= 1;
            if !tween
                .sequence
                .as_mut()
                .is_some_and(TweenSequenceRun::advance)
            {
                tween.playing = Some(false);
                current_tween_state = TweenStateStatus::TsCompleted;
                break 1.0;
            }
            // The next step starts where this one ended, not at this frame.
            tween.start_time += duration;
        };

        tween.playing = tween.data.playing;
        if tween.playing == Some(false) {
            // get paused
            current_tween_state = TweenStateStatus::TsPaused;
            tween.paused_time = Some(now);
        }

        // Update TweenState only on transitions (TsActive → TsPaused / TsCompleted,
        // or first frame after creation). SDK7 userland reads `state`, not
        // `current_time` mid-flight — emitting the same TsActive every frame
        // pumps ~135 dirty entries/frame into the V8 recv path for nothing.
        // See docs/bench/profile-deep-2026-05.md for measurement.
        let new_state = current_tween_state as i32;
        if tween.last_emitted_state != Some(new_state) {
            SceneCrdtStateProtoComponents::get_tween_state_mut(crdt_state).put(
                *entity,
                Some(PbTweenState {
                    current_time: progress,
                    state: new_state,
                }),
            );
            tween.last_emitted_state = Some(new_state);
        }

        // if we paused the tween, we skip the transform update
        if tween.playing == Some(false) {
            continue;
        }

        // Update last_update for next frame's delta time calculation
        tween.last_update = now;

        // get entity transform from crdt state
        let mut transform: DclTransformAndParent = crdt_state
            .get_transform_mut()
            .get(entity)
            .and_then(|transform| transform.value.clone())
            .unwrap_or_default();

        let reversed = tween.sequence.as_ref().is_some_and(|run| run.reversed);
        let (step, resolved_move_rotate_scale) = match tween.sequence.as_mut() {
            Some(run) if run.index > 0 => (
                &run.def.sequence[run.index - 1],
                &mut run.resolved[run.index],
            ),
            Some(run) => (&tween.data, &mut run.resolved[0]),
            None => (&tween.data, &mut tween.resolved_move_rotate_scale),
        };

        // calculate new transform with the tween
        let ease_value = get_ease_fn(step.easing_function())(progress);
        // A yoyo step on its way back runs from end to start with the same easing.
        let ease_value = if reversed {
            1.0 - ease_value
        } else {
            ease_value
        };
        let new_transform = match &step.mode {
            Some(Mode::Move(data)) => {
                let start = data.start.clone().unwrap().to_godot();
                let end = data.end.clone().unwrap().to_godot();

                if data.face_direction == Some(true) {
                    let direction = if reversed { start - end } else { end - start }.normalized();
                    let basis = if direction.is_zero_approx() {
                        Basis::IDENTITY
                    } else {
                        let v_x = godot::builtin::Vector3::UP.cross(direction);
                        let v_x = if v_x.is_zero_approx() {
                            // same workaround as bevy-explorer
                            // when the direction is colinear to the up vector, we use the forward vector as up+
                            godot::builtin::Vector3::FORWARD.cross(direction)
                        } else {
                            v_x
                        }
                        .normalized();
                        let v_y = direction.cross(v_x);

                        let mut basis = Basis::IDENTITY;
                        basis.set_col_a(v_x);
                        basis.set_col_b(v_y);
                        basis.set_col_c(direction);
                        basis
                    };

                    transform.rotation = basis.get_quaternion();
                }

                transform.translation = start + ((end - start) * ease_value);
                transform
            }
            Some(Mode::Rotate(data)) => {
                let start = normalize_or_identity(data.start.clone().unwrap().to_godot());
                let end = normalize_or_identity(data.end.clone().unwrap().to_godot());
                // Use slerp instead of component-wise lerp so the rotation follows the
                // shortest arc at constant angular velocity. Godot's slerp internally
                // negates `end` when dot(start, end) < 0, handling the quaternion double
                // cover (q and -q are the same rotation) — that's what stops the segment
                // from spinning the long way around and snapping back (issue #2320).
                transform.rotation = start.slerp(end, ease_value);
                transform
            }
            Some(Mode::Scale(data)) => {
                let start = data.start.clone().unwrap().to_godot();
                let end = data.end.clone().unwrap().to_godot();
                transform.scale = start + ((end - start) * ease_value);
                transform
            }
            Some(Mode::MoveRotateScale(data)) => {
                // Omitted endpoints fall back to the transform at tween start, like Unity.
                let current = (transform.translation, transform.rotation, transform.scale);
                let r =
                    *resolved_move_rotate_scale.get_or_insert_with(|| ResolvedMoveRotateScale {
                        position: (
                            data.position_start
                                .clone()
                                .map_or(current.0, |v| v.to_godot()),
                            data.position_end
                                .clone()
                                .map_or(current.0, |v| v.to_godot()),
                        ),
                        rotation: (
                            data.rotation_start
                                .clone()
                                .map_or(current.1, |q| q.to_godot()),
                            data.rotation_end
                                .clone()
                                .map_or(current.1, |q| q.to_godot()),
                        ),
                        scale: (
                            data.scale_start.clone().map_or(current.2, |v| v.to_godot()),
                            data.scale_end.clone().map_or(current.2, |v| v.to_godot()),
                        ),
                    });
                let (position_start, position_end) = r.position;
                let (rotation_start, rotation_end) = r.rotation;
                let (scale_start, scale_end) = r.scale;

                transform.translation =
                    position_start + ((position_end - position_start) * ease_value);
                transform.rotation = normalize_or_identity(rotation_start)
                    .slerp(normalize_or_identity(rotation_end), ease_value);
                transform.scale = scale_start + ((scale_end - scale_start) * ease_value);
                transform
            }
            Some(Mode::MoveContinuous(data)) => {
                // MoveContinuous: Apply incremental position change based on direction and speed
                let direction = data
                    .direction
                    .clone()
                    .map(|d| d.to_godot())
                    .unwrap_or(godot::builtin::Vector3::ZERO);
                let speed = data.speed;
                let delta = direction * speed * delta_time;
                transform.translation += delta;
                transform
            }
            Some(Mode::RotateContinuous(data)) => {
                // RotateContinuous: direction is an orientation quaternion
                // Speed is in DEGREES per second
                let raw_direction = data.direction.clone().map(|d| d.to_godot());
                let speed = data.speed;

                // Derive rotation axis by rotating Vector3::UP through the quaternion
                // This matches Unity's: axis = (direction * Vector3.up).normalized
                // The axis stays in DCL coordinate space (conversion happens in to_godot_transform_3d)
                let axis = raw_direction
                    .and_then(|q| {
                        // Quaternion must be normalized for multiplication
                        if q.is_normalized() {
                            Some(q * godot::builtin::Vector3::UP)
                        } else if q.length_squared() > 0.0001 {
                            Some(q.normalized() * godot::builtin::Vector3::UP)
                        } else {
                            None
                        }
                    })
                    .unwrap_or(godot::builtin::Vector3::UP);

                // Unity: if (axis.sqrMagnitude < 1e-6f) axis = Vector3.up;
                let axis_normalized = if axis.length_squared() > 1e-6 {
                    axis.normalized()
                } else {
                    godot::builtin::Vector3::UP
                };

                // Speed is in degrees per second, convert to radians
                let angle_radians = speed.to_radians() * delta_time;

                // Create rotation quaternion for this frame's rotation step
                let half_angle = angle_radians / 2.0;
                let sin_half = half_angle.sin();
                let cos_half = half_angle.cos();
                let rotation_step = godot::builtin::Quaternion::new(
                    axis_normalized.x * sin_half,
                    axis_normalized.y * sin_half,
                    axis_normalized.z * sin_half,
                    cos_half,
                );

                // Apply the rotation step to the current rotation
                let current = transform.rotation.normalized();
                transform.rotation = (current * rotation_step).normalized();

                tracing::debug!(
                    "[Tween] RotateContinuous: entity={:?}, axis={:?}, speed={} deg/s, angle_rad={:.6}, result={:?}",
                    entity, axis_normalized, speed, angle_radians, transform.rotation
                );

                transform
            }
            Some(Mode::TextureMove(data)) => {
                // TextureMove: Interpolate UV offset/tiling between start and end
                let start = data
                    .start
                    .clone()
                    .map(|v| v.to_godot())
                    .unwrap_or(godot::builtin::Vector2::ZERO);
                let end = data
                    .end
                    .clone()
                    .map(|v| v.to_godot())
                    .unwrap_or(godot::builtin::Vector2::ZERO);
                let movement_type = TextureMovementType::from_i32(data.movement_type.unwrap_or(0))
                    .unwrap_or(TextureMovementType::TmtOffset);

                let value = start + ((end - start) * ease_value);

                // Get or create texture animation state
                let tex_anim = scene.texture_animations.entry(*entity).or_default();

                match movement_type {
                    TextureMovementType::TmtOffset => tex_anim.uv_offset = value,
                    TextureMovementType::TmtTiling => tex_anim.uv_scale = value,
                }

                // Queue UV animation to apply after the loop (to avoid borrow issues)
                texture_animations_to_apply.push((*entity, tex_anim.clone()));
                continue;
            }
            Some(Mode::TextureMoveContinuous(data)) => {
                // TextureMoveContinuous: Apply incremental UV change based on direction and speed
                let direction = data
                    .direction
                    .clone()
                    .map(|v| v.to_godot())
                    .unwrap_or(godot::builtin::Vector2::ZERO);
                let speed = data.speed;
                let movement_type = TextureMovementType::from_i32(data.movement_type.unwrap_or(0))
                    .unwrap_or(TextureMovementType::TmtOffset);

                let delta = direction * speed * delta_time;

                // Get or create texture animation state
                let tex_anim = scene.texture_animations.entry(*entity).or_default();

                match movement_type {
                    TextureMovementType::TmtOffset => tex_anim.uv_offset += delta,
                    TextureMovementType::TmtTiling => tex_anim.uv_scale += delta,
                }

                // Queue UV animation to apply after the loop (to avoid borrow issues)
                texture_animations_to_apply.push((*entity, tex_anim.clone()));
                continue;
            }
            _ => {
                continue;
            }
        };

        // Mark entity as kinematic (has active tween moving it)
        scene.kinematic_entities.insert(*entity);

        // set new transform to the entity
        crdt_state
            .get_transform_mut()
            .put(*entity, Some(new_transform));

        // set the component as dirty for further processing
        if let Some(dirty) = scene
            .current_dirty
            .lww_components
            .get_mut(&SceneComponentId::TRANSFORM)
        {
            dirty.insert_if_not_exists(*entity);
        } else {
            scene
                .current_dirty
                .lww_components
                .insert(SceneComponentId::TRANSFORM, vec![*entity]);
        }
    }

    // Apply texture animations to meshes (after the main loop to avoid borrow issues)
    for (entity, tex_anim) in texture_animations_to_apply {
        apply_texture_animation_to_entity(scene, &entity, &tex_anim);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The (step, reversed) pairs a sequence plays, up to `count`.
    fn played(sequence_len: usize, r#loop: Option<TweenLoop>, count: usize) -> Vec<(usize, bool)> {
        let mut run = TweenSequenceRun::new(PbTweenSequence {
            sequence: vec![PbTween::default(); sequence_len],
            r#loop: r#loop.map(|l| l as i32),
        });
        let mut played = vec![(run.index, run.reversed)];
        while played.len() < count && run.advance() {
            played.push((run.index, run.reversed));
        }
        played
    }

    #[test]
    fn without_a_loop_each_step_plays_once() {
        assert_eq!(played(2, None, 10), [(0, false), (1, false), (2, false)]);
    }

    #[test]
    fn restart_plays_the_scene_tween_again_after_the_last_step() {
        assert_eq!(
            played(2, Some(TweenLoop::TlRestart), 5),
            [(0, false), (1, false), (2, false), (0, false), (1, false)]
        );
    }

    #[test]
    fn yoyo_plays_every_step_backwards_to_the_start() {
        assert_eq!(
            played(2, Some(TweenLoop::TlYoyo), 8),
            [
                (0, false),
                (1, false),
                (2, false),
                (2, true),
                (1, true),
                (0, true),
                (0, false),
                (1, false)
            ]
        );
    }

    #[test]
    fn yoyo_with_an_empty_sequence_bounces_the_scene_tween() {
        assert_eq!(
            played(0, Some(TweenLoop::TlYoyo), 4),
            [(0, false), (0, true), (0, false), (0, true)]
        );
    }
}
