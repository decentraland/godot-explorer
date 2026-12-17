use godot::builtin::Vector3;

use crate::{
    dcl::{
        components::{proto_components, SceneComponentId, SceneEntityId},
        crdt::{
            last_write_wins::LastWriteWinsComponentOperation, SceneCrdtState,
            SceneCrdtStateProtoComponents,
        },
        SceneId,
    },
    scene_runner::scene::Scene,
};

/// The pushes a scene puts on the player, in Godot axes. `legacy_*` come from `vector` (Physics 1,
/// the Unity explorer's rules), `physics_*` from `vector_2` (Physics 2, dcl-one#4835).
#[derive(Clone, Debug, Default)]
pub struct PlayerPushes {
    pub legacy_force: Vector3,
    pub physics_force: Vector3,
    /// Drained each physics tick by the player controller.
    pub legacy_impulses: Vec<Vector3>,
    pub physics_impulses: Vec<Vector3>,
}

/// Convert a DCL scene-space vector to Godot world-space (Z is negated).
fn scene_vec_to_godot(v: &proto_components::common::Vector3) -> Vector3 {
    Vector3::new(v.x, v.y, -v.z)
}

/// Bound on each component of a push, so a tick's summed pushes stay finite.
const MAX_PUSH_COMPONENT: f32 = 1e6;

/// A scene's push in Godot axes, or none when it is not finite: a NaN or an infinity would stay
/// in the player's speed for the session (dcl-one `finite_push`).
fn finite_push(v: &proto_components::common::Vector3) -> Option<Vector3> {
    let v = scene_vec_to_godot(v);
    v.is_finite().then(|| {
        v.clamp(
            Vector3::splat(-MAX_PUSH_COMPONENT),
            Vector3::splat(MAX_PUSH_COMPONENT),
        )
    })
}

/// Update the per-scene cached forces from the player's `PBPhysicsCombinedForce`.
/// Non-current scenes are cleared so wind zones stop the moment the player leaves.
pub fn update_physics_combined_force(
    scene: &mut Scene,
    crdt_state: &mut SceneCrdtState,
    current_parcel_scene_id: &SceneId,
) {
    let is_current_parcel_scene = scene.scene_id == *current_parcel_scene_id;
    let pushes = &mut scene.player_pushes;

    if !is_current_parcel_scene {
        pushes.legacy_force = Vector3::ZERO;
        pushes.physics_force = Vector3::ZERO;
        return;
    }

    let force_component = SceneCrdtStateProtoComponents::get_physics_combined_force(crdt_state);
    let pb = force_component
        .get(&SceneEntityId::PLAYER)
        .and_then(|entry| entry.value.as_ref());
    let legacy = pb
        .and_then(|pb| pb.vector.as_ref())
        .and_then(finite_push)
        .unwrap_or(Vector3::ZERO);
    let physics = pb
        .and_then(|pb| pb.vector_2.as_ref())
        .and_then(finite_push)
        .unwrap_or(Vector3::ZERO);

    if legacy != pushes.legacy_force || physics != pushes.physics_force {
        tracing::debug!(
            "physics_combined: force changed on scene {:?}: legacy {:?} → {:?}, physics {:?} → {:?}",
            scene.scene_id,
            pushes.legacy_force,
            legacy,
            pushes.physics_force,
            physics
        );
    }
    pushes.legacy_force = legacy;
    pushes.physics_force = physics;
}

/// Queue one impulse per CRDT write of the player's `PBPhysicsCombinedImpulse`.
///
/// The proto says `event_id` is the renderer's dedup key, but production scenes
/// (Genesis Plaza, etc.) ship with `eventId: 0` hardcoded and expect each
/// `createOrReplace` call to fire the impulse. So we gate on the CRDT dirty
/// signal alone — one write, one fire — and ignore `event_id`.
pub fn update_physics_combined_impulse(
    scene: &mut Scene,
    crdt_state: &mut SceneCrdtState,
    current_parcel_scene_id: &SceneId,
) {
    let dirty_lww_components = &scene.current_dirty.lww_components;
    let is_current_parcel_scene = scene.scene_id == *current_parcel_scene_id;

    if !is_current_parcel_scene {
        return;
    }

    let is_dirty = dirty_lww_components
        .get(&SceneComponentId::PHYSICS_COMBINED_IMPULSE)
        .is_some_and(|entities| entities.contains(&SceneEntityId::PLAYER));

    if !is_dirty {
        return;
    }

    let impulse_component = SceneCrdtStateProtoComponents::get_physics_combined_impulse(crdt_state);
    let Some(entry) = impulse_component.get(&SceneEntityId::PLAYER) else {
        return;
    };
    let Some(pb) = entry.value.as_ref() else {
        return;
    };

    let legacy = pb.vector.as_ref().and_then(finite_push);
    let physics = pb.vector_2.as_ref().and_then(finite_push);
    tracing::debug!(
        "physics_combined: queue impulse event_id={} legacy={:?} physics={:?}",
        pb.event_id,
        legacy,
        physics,
    );
    if let Some(legacy) = legacy {
        scene.player_pushes.legacy_impulses.push(legacy);
    }
    if let Some(physics) = physics {
        scene.player_pushes.physics_impulses.push(physics);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proto(x: f32, y: f32, z: f32) -> proto_components::common::Vector3 {
        proto_components::common::Vector3 { x, y, z }
    }

    #[test]
    fn a_push_that_is_not_finite_is_dropped() {
        for bad in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            assert_eq!(finite_push(&proto(bad, 1.0, 1.0)), None);
            assert_eq!(finite_push(&proto(1.0, bad, 1.0)), None);
            assert_eq!(finite_push(&proto(1.0, 1.0, bad)), None);
        }
    }

    #[test]
    fn a_finite_push_is_bounded_in_godot_axes() {
        assert_eq!(
            finite_push(&proto(1.0, 2.0, 3.0)),
            Some(Vector3::new(1.0, 2.0, -3.0))
        );
        assert_eq!(
            finite_push(&proto(f32::MAX, -f32::MAX, 0.0)),
            Some(Vector3::new(MAX_PUSH_COMPONENT, -MAX_PUSH_COMPONENT, 0.0))
        );
    }
}
