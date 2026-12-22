use crate::{
    dcl::{
        components::{
            proto_components::{
                self,
                sdk::components::{
                    common::RaycastHit, pb_raycast, PbRaycast, PbRaycastResult, RaycastQueryType,
                    RaycastShape,
                },
            },
            SceneComponentId, SceneEntityId,
        },
        crdt::{
            last_write_wins::LastWriteWinsComponentOperation, SceneCrdtState,
            SceneCrdtStateProtoComponents,
        },
    },
    godot_classes::dcl_global::DclGlobal,
    scene_runner::{
        components::{avatar_cast::AvatarCast, physics_layers},
        scene::Scene,
    },
};
use godot::{
    classes::{PhysicsDirectSpaceState3D, PhysicsRayQueryParameters3D},
    prelude::*,
};

/// Longest ray, whatever the scene asks for.
const MAX_RAYCAST_DISTANCE: f32 = 1000.0;
/// Hits of a RQT_QUERY_ALL raycast at most.
const MAX_RAYCAST_HITS: usize = 11;

/// Takes note of the raycasts the output being applied asks for; `run_raycasts` casts them.
pub fn update_raycasts(scene: &mut Scene, crdt_state: &SceneCrdtState) {
    let dirty_lww_components = &scene.current_dirty.lww_components;
    let raycast_component = SceneCrdtStateProtoComponents::get_raycast(crdt_state);

    if let Some(raycast_dirty) = dirty_lww_components.get(&SceneComponentId::RAYCAST) {
        for entity in raycast_dirty {
            let new_value = raycast_component.get(entity);
            if new_value.is_none() {
                scene.continuos_raycast.remove(entity);
                continue;
            }

            if let Some(raycast_value) = new_value.unwrap().value.as_ref() {
                if raycast_value.continuous() {
                    scene.continuos_raycast.insert(*entity);
                } else {
                    scene.continuos_raycast.remove(entity);
                    scene.pending_raycasts.insert(*entity);
                }
            } else {
                scene.continuos_raycast.remove(entity);
            }
        }
    }
}

/// Casts into the reply being built, so the results match the player and camera poses that the
/// same reply carries.
pub fn run_raycasts(scene: &mut Scene, crdt_state: &mut SceneCrdtState) {
    if scene.pending_raycasts.is_empty() && scene.continuos_raycast.is_empty() {
        return;
    }

    let mut raycasts = std::mem::take(&mut scene.pending_raycasts);
    raycasts.extend(scene.continuos_raycast.iter().copied());
    let raycast_component = SceneCrdtStateProtoComponents::get_raycast(crdt_state);
    let mut raycast_results = Vec::new();
    for entity in raycasts {
        let (_, node_3d) = scene.godot_dcl_scene.ensure_node_3d(&entity);

        let Some(raycast) = raycast_component.get(&entity) else {
            continue;
        };

        let Some(raycast) = raycast.value.as_ref() else {
            continue;
        };

        let result = do_raycast(scene, &node_3d, raycast);
        raycast_results.push((entity, result));
    }

    let raycast_result_component =
        SceneCrdtStateProtoComponents::get_raycast_result_mut(crdt_state);

    for (entity, result) in raycast_results {
        raycast_result_component.put(entity, Some(result));
    }
}

fn do_raycast(scene: &mut Scene, node_3d: &Gd<Node3D>, raycast: &PbRaycast) -> PbRaycastResult {
    let tick_number = scene.tick_number;
    let query_type = match RaycastQueryType::from_i32(raycast.query_type) {
        Some(query_type) => {
            if query_type == RaycastQueryType::RqtNone {
                return PbRaycastResult::default();
            } else {
                query_type
            }
        }
        _ => {
            return PbRaycastResult::default();
        }
    };

    let scene_position = scene.godot_dcl_scene.root_node_3d.get_global_position();

    let global_origin_offset = if let Some(offset) = raycast.origin_offset.as_ref() {
        let transform = node_3d
            .get_global_transform()
            .translated_local(Vector3::new(offset.x, offset.y, -offset.z));
        transform.origin
    } else {
        node_3d.get_global_position()
    };

    let raycast_from = global_origin_offset;

    let direction = match raycast.direction.as_ref() {
        Some(direction) => match direction {
            pb_raycast::Direction::LocalDirection(local_direction) => {
                let local_direction =
                    Vector3::new(local_direction.x, local_direction.y, -local_direction.z);

                quaternion_multiply_vector(
                    &node_3d.get_global_transform().basis.get_quaternion(),
                    &local_direction,
                )
            }
            pb_raycast::Direction::GlobalDirection(global_direction) => {
                Vector3::new(global_direction.x, global_direction.y, -global_direction.z)
            }

            pb_raycast::Direction::GlobalTarget(global_target) => {
                Vector3::new(global_target.x, global_target.y, -global_target.z) + scene_position
                    - raycast_from
            }
            pb_raycast::Direction::TargetEntity(target_entity) => {
                let target_entity: SceneEntityId = SceneEntityId::from_i32(*target_entity as i32);
                if let Some(target_entity_node_3d) =
                    scene.godot_dcl_scene.get_node_or_null_3d(&target_entity)
                {
                    target_entity_node_3d.get_global_position() - raycast_from
                } else {
                    scene_position - raycast_from
                }
            }
        },
        None => Vector3::UP,
    }
    .normalized();
    let raycast_distance = raycast.max_distance.clamp(0.0, MAX_RAYCAST_DISTANCE);
    let raycast_to = raycast_from + direction * raycast_distance;

    // TODO: check unwrap
    let mut space = node_3d
        .get_world_3d()
        .unwrap()
        .get_direct_space_state()
        .unwrap();
    let mut raycast_query = PhysicsRayQueryParameters3D::new_gd();
    let collision_mask = raycast.collision_mask.unwrap_or(3);

    raycast_query.set_from(raycast_from);
    raycast_query.set_to(raycast_to);
    raycast_query.set_collision_mask(physics_layers::query_mask(collision_mask));

    // debug drawing the ray
    if let Some(mut global) = DclGlobal::try_singleton() {
        let id: i64 = node_3d.instance_id().to_i64();
        global.call_deferred(
            "add_raycast",
            &[
                Variant::from(id),
                Variant::from(1.0),
                Variant::from(raycast_from),
                Variant::from(raycast_to),
            ],
        );
    }

    let max_hits = match query_type {
        RaycastQueryType::RqtHitFirst => 1,
        RaycastQueryType::RqtQueryAll => MAX_RAYCAST_HITS,
        RaycastQueryType::RqtNone => 0,
    };
    let include_world = raycast.include_world();
    let mut avatar_cast = (raycast.shape() == RaycastShape::RsAvatar)
        .then(|| scene.avatar_cast.take().unwrap_or_default());
    let mut hits = vec![];
    for _ in 0..max_hits {
        let found = match avatar_cast.as_mut() {
            Some(cast) => get_avatar_hit(scene, &mut space, cast, &raycast_query, include_world),
            None => get_raycast_hit(scene, &mut space, &raycast_query, include_world),
        };
        let Some((hit, rid)) = found else {
            break;
        };
        hits.extend(hit);
        let mut exclude = raycast_query.get_exclude();
        exclude.push(rid);
        raycast_query.set_exclude(&exclude);
    }
    if avatar_cast.is_some() {
        scene.avatar_cast = avatar_cast;
    }

    PbRaycastResult {
        // timestamp is a correlation id, copied from the PBRaycast
        timestamp: raycast.timestamp,
        // the starting point of the ray in global coordinates
        global_origin: Some(proto_components::common::Vector3 {
            x: raycast_from.x - scene_position.x,
            y: raycast_from.y - scene_position.y,
            z: -(raycast_from.z - scene_position.z),
        }),
        // the direction vector of the ray in global coordinates
        direction: Some(proto_components::common::Vector3 {
            x: direction.x,
            y: direction.y,
            z: -direction.z,
        }),
        // zero or more hits
        hits,
        // number of tick in which the event was produced, equals to EngineInfo.tick_number
        tick_number,
    }
}

/// Whose collider a cast met, as far as the casting scene may know.
enum HitOwner {
    Entity(u32),
    /// Something of another scene or of the world: its identity stays hidden.
    World,
}

/// None when the collider ends the query without counting as a hit.
fn hit_owner(scene: &Scene, collider: &mut Gd<Object>, include_world: bool) -> Option<HitOwner> {
    if collider.has_meta("dcl_entity_id")
        && collider.get_meta("dcl_scene_id").to::<i32>() == scene.scene_id.0
    {
        let entity_id = collider.get_meta("dcl_entity_id").to::<i32>();
        return Some(HitOwner::Entity(entity_id as u32));
    }
    include_world.then_some(HitOwner::World)
}

fn get_avatar_hit(
    scene: &Scene,
    space: &mut Gd<PhysicsDirectSpaceState3D>,
    cast: &mut AvatarCast,
    raycast_query: &Gd<PhysicsRayQueryParameters3D>,
    include_world: bool,
) -> Option<(Option<RaycastHit>, Rid)> {
    let from = raycast_query.get_from();
    let motion = raycast_query.get_to() - from;
    let hit = cast.nearest(
        space,
        from,
        motion,
        raycast_query.get_collision_mask(),
        &raycast_query.get_exclude(),
    )?;
    let Some(mut collider) = hit.collider else {
        return Some((None, hit.rid));
    };
    let owner = hit_owner(scene, &mut collider, include_world)?;
    let (entity_id, mesh_name) = match owner {
        HitOwner::Entity(id) => (Some(id), RaycastHit::mesh_name_of(&collider)),
        HitOwner::World => (None, None),
    };
    let scene_position = scene.godot_dcl_scene.root_node_3d.get_global_position();
    let to_scene = |v: Vector3| proto_components::common::Vector3 {
        x: v.x,
        y: v.y,
        z: -v.z,
    };
    let raycast_hit = RaycastHit {
        position: Some(to_scene(hit.position - scene_position)),
        global_origin: Some(to_scene(from - scene_position)),
        direction: Some(to_scene(motion)),
        normal_hit: Some(to_scene(hit.normal)),
        length: hit.distance,
        mesh_name,
        entity_id,
    };
    Some((Some(raycast_hit), hit.rid))
}

fn get_raycast_hit(
    scene: &Scene,
    space: &mut Gd<PhysicsDirectSpaceState3D>,
    raycast_query: &Gd<PhysicsRayQueryParameters3D>,
    include_world: bool,
) -> Option<(Option<RaycastHit>, Rid)> {
    let raycast_result = space.intersect_ray(raycast_query);
    let rid = raycast_result.get("rid")?.to::<Rid>();
    let Some(mut collider) = raycast_result
        .get("collider")
        .and_then(|collider| collider.try_to::<Gd<Object>>().ok())
        .filter(|collider| collider.is_instance_valid())
    else {
        return Some((None, rid));
    };

    // Note here, if the collider is not in the scene, it stops all query type
    let owner = hit_owner(scene, &mut collider, include_world)?;
    let entity_id = match owner {
        HitOwner::Entity(id) => Some(id),
        HitOwner::World => None,
    };

    let scene_position = scene.godot_dcl_scene.root_node_3d.get_global_position();
    let mut raycast_data: RaycastHit = RaycastHit::from_godot_raycast(
        scene_position,
        raycast_query.get_from(),
        &raycast_result,
        entity_id,
    )?;
    if entity_id.is_none() {
        raycast_data.mesh_name = None;
    }

    Some((Some(raycast_data), rid))
}

// TODO: move to a impl for godot::Quaternion
fn quaternion_multiply_vector(q: &Quaternion, v: &Vector3) -> Vector3 {
    let ix = q.w * v.x + q.y * v.z - q.z * v.y;
    let iy = q.w * v.y + q.z * v.x - q.x * v.z;
    let iz = q.w * v.z + q.x * v.y - q.y * v.x;
    let iw = -q.x * v.x - q.y * v.y - q.z * v.z;
    Vector3 {
        x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
        y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
        z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
    }
}
