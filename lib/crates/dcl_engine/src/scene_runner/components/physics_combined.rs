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

/// The pushes a scene puts on the player, in Godot axes. `legacy_*` come from `vector` (the
/// Unity explorer's rules), `physics_*` from `physics_vector` (dcl-one#4496).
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

fn to_godot_or_zero(v: Option<&proto_components::common::Vector3>) -> Vector3 {
    v.map(scene_vec_to_godot).unwrap_or(Vector3::ZERO)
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
    let legacy = to_godot_or_zero(pb.and_then(|pb| pb.vector.as_ref()));
    let physics = to_godot_or_zero(pb.and_then(|pb| pb.physics_vector.as_ref()));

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

    let legacy = pb.vector.as_ref().map(scene_vec_to_godot);
    let physics = pb.physics_vector.as_ref().map(scene_vec_to_godot);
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
