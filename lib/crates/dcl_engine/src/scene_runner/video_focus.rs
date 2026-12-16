//! The way into Focus Mode: the playing video screen under the pointer, the client's claim on the
//! pointer over it and the tap that opens it. Most screens have no collider, so a screen is found
//! by its mesh bounds along the pointer ray as well as by the physics hit.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use godot::classes::{Camera3D, MeshInstance3D, Node, PhysicsRayQueryParameters3D};
use godot::prelude::*;

use super::components::gltf_node_modifiers::{find_node_by_path, get_gltf_container};
use super::scene::{GodotDclRaycastResult, Scene};
use crate::dcl::components::material::{DclMaterial, DclSourceTex};
use crate::dcl::components::proto_components::sdk::components::common::InputAction;
use crate::dcl::components::SceneEntityId;
use crate::dcl::SceneId;
use crate::godot_classes::dcl_video_player::DclVideoPlayer;

/// How far a screen can be for the prompt: wider than the 10 m passport range because event
/// screens are large and watched from a distance.
const MAX_DISTANCE: f32 = 30.0;
/// A pointer collider this close in front of a screen's surface is its click box (scenes size the
/// collider separately when the model is scaled), so it is claimed too. A deeper box is claimed
/// when its entity is related to the screen's (`Scene::is_click_box_of`).
const CLICK_BOX_TOLERANCE: f32 = 0.25;
/// Held longer, a press is not a tap.
const TAP_MAX: Duration = Duration::from_secs(1);

/// The playing screen under the pointer this tick.
pub struct HoveredScreen {
    pub player: Gd<DclVideoPlayer>,
    /// The collider hit is the screen or its click box: a tap there opens Focus Mode even where
    /// the scene bound its own handler to the pointer (the Genesis Plaza theatre's camera mode).
    /// The scene keeps hover and the other buttons.
    pub claims_pointer: bool,
}

/// `ray` is the pointer ray's origin and unit direction; `occluded(from, to)` says whether physics
/// geometry stands between two points.
pub fn hovered_screen(
    scenes: &HashMap<SceneId, Scene>,
    hit: Option<&GodotDclRaycastResult>,
    ray: Option<(Vector3, Vector3)>,
    occluded: impl Fn(Vector3, Vector3) -> bool,
) -> Option<HoveredScreen> {
    let hit_screen = hit.and_then(|hit| {
        scenes
            .get(&hit.scene_id)?
            .video_player_for_entity(&hit.entity_id)
    });
    if let Some(player) = hit_screen {
        return Some(HoveredScreen {
            player,
            claims_pointer: true,
        });
    }
    let (from, dir) = ray?;
    let max_distance = hit.map_or(MAX_DISTANCE, |hit| hit.hit.length.min(MAX_DISTANCE));
    let (distance, scene_id, screen, player) = scenes
        .iter()
        .filter_map(|(scene_id, scene)| {
            scene
                .video_screen_along_ray(from, dir)
                .map(|(distance, screen, player)| (distance, *scene_id, screen, player))
        })
        .filter(|(distance, ..)| *distance <= max_distance)
        .min_by(|a, b| a.0.total_cmp(&b.0))?;
    // Only the nearest candidate is tested: a screen hidden behind a wall in front of a visible
    // one would need a raycast per candidate, for a layout that does not occur.
    if occluded(from, from + dir * distance) {
        return None;
    }
    let claims_pointer = hit.is_some_and(|hit| {
        (hit.hit.length - distance).abs() <= CLICK_BOX_TOLERANCE
            || (hit.scene_id == scene_id
                && scenes
                    .get(&scene_id)
                    .is_some_and(|scene| scene.is_click_box_of(&hit.entity_id, &screen)))
    });
    Some(HoveredScreen {
        player,
        claims_pointer,
    })
}

/// Whether physics-only geometry (a wall whose collider is not on the pointer layer) stands
/// between `from` and `to`. Called only once a screen is within reach, so this second raycast is
/// rare.
pub fn ray_occluded(
    camera: Option<Gd<Camera3D>>,
    exclude: &Array<Rid>,
    from: Vector3,
    to: Vector3,
) -> bool {
    const CL_POINTER_OR_PHYSICS: u32 = 3;
    // A screen's own collider sits on the surface the bounds test hit; that one does not count.
    const SURFACE_TOLERANCE: f32 = 0.05;
    let Some(mut space) = camera
        .and_then(|camera| camera.get_world_3d())
        .and_then(|world| world.get_direct_space_state())
    else {
        return false;
    };
    let Some(mut query) = PhysicsRayQueryParameters3D::create(from, to) else {
        return false;
    };
    query.set_collision_mask(CL_POINTER_OR_PHYSICS);
    query.set_exclude(exclude);
    let Some(position) = space.intersect_ray(&query).get("position") else {
        return false;
    };
    position.to::<Vector3>().distance_to(from) + SURFACE_TOLERANCE < to.distance_to(from)
}

/// A pointer press and release on a hovered screen, within `TAP_MAX`.
#[derive(Default)]
pub struct ScreenTap {
    pressed_at: Option<Instant>,
}

impl ScreenTap {
    pub fn tapped(&mut self, hovering: bool, inputs: &HashSet<(InputAction, bool)>) -> bool {
        self.tapped_at(Instant::now(), hovering, inputs)
    }

    fn tapped_at(
        &mut self,
        now: Instant,
        hovering: bool,
        inputs: &HashSet<(InputAction, bool)>,
    ) -> bool {
        if !hovering {
            self.pressed_at = None;
            return false;
        }
        if inputs.contains(&(InputAction::IaPointer, true)) {
            self.pressed_at = Some(now);
        }
        inputs.contains(&(InputAction::IaPointer, false))
            && self
                .pressed_at
                .take()
                .is_some_and(|at| now.duration_since(at) < TAP_MAX)
    }
}

impl Scene {
    /// The video player a screen entity shows: through its Material on a MeshRenderer, or through
    /// a GltfNodeModifiers material on one of its glTF nodes (the Genesis Plaza theatre). LiveKit
    /// streams, HLS/MP4 URLs and local files all end in one DclVideoPlayer per video entity.
    pub fn video_player_for_entity(&self, entity_id: &SceneEntityId) -> Option<Gd<DclVideoPlayer>> {
        if let Some(player) = self
            .materials
            .get(entity_id)
            .and_then(|item| self.playing_video_of(&item.dcl_mat))
        {
            return Some(player);
        }
        // Video materials never leave `pending_materials`: they are bound again every frame.
        self.gltf_node_modifier_states
            .get(entity_id)?
            .pending_materials
            .values()
            .find_map(|item| self.playing_video_of(&item.dcl_material))
    }

    /// The nearest video screen along the ray, by its mesh bounds rather than a collider: its
    /// distance from `from`, its entity and its player.
    fn video_screen_along_ray(
        &self,
        from: Vector3,
        dir: Vector3,
    ) -> Option<(f32, SceneEntityId, Gd<DclVideoPlayer>)> {
        // Runs every physics tick: most scenes have no video, so they cost one check.
        if self.video_players.is_empty() {
            return None;
        }
        let mut nearest: Option<(f32, SceneEntityId, Gd<DclVideoPlayer>)> = None;
        let mut consider = |mesh: &Gd<MeshInstance3D>, entity: &SceneEntityId, player| {
            let Some(distance) = mesh_bounds_hit_distance(mesh, from, dir) else {
                return;
            };
            if nearest.as_ref().is_none_or(|(best, ..)| distance < *best) {
                nearest = Some((distance, *entity, player));
            }
        };

        for (entity, item) in &self.materials {
            let Some(player) = self.playing_video_of(&item.dcl_mat) else {
                continue;
            };
            let mesh = self
                .godot_dcl_scene
                .get_node_or_null_3d(entity)
                .and_then(|node| node.try_get_node_as::<MeshInstance3D>("MeshRenderer"));
            if let Some(mesh) = mesh {
                consider(&mesh, entity, player);
            }
        }

        for (entity, state) in &self.gltf_node_modifier_states {
            let videos: Vec<(&String, Gd<DclVideoPlayer>)> = state
                .pending_materials
                .iter()
                .filter_map(|(key, item)| {
                    self.playing_video_of(&item.dcl_material)
                        .map(|player| (key, player))
                })
                .collect();
            if videos.is_empty() {
                continue;
            }
            let Some(gltf_root) = self
                .godot_dcl_scene
                .get_node_or_null_3d(entity)
                .and_then(get_gltf_container)
                .and_then(|container| container.bind().get_gltf_resource())
            else {
                continue;
            };
            for (key, player) in videos {
                // Per-surface entries are keyed "<node path>:<surface index>".
                let path = match key.rsplit_once(':') {
                    Some((path, surface)) if surface.parse::<u32>().is_ok() => path,
                    _ => key.as_str(),
                };
                let mesh = find_node_by_path(&gltf_root, path)
                    .and_then(|node| node.try_cast::<MeshInstance3D>().ok());
                if let Some(mesh) = mesh {
                    consider(&mesh, entity, player);
                }
            }
        }
        nearest
    }

    /// Whether `collider` is the click box of the screen `screen`: a child or parent of it at any
    /// depth, or a sibling under a shared parent. Siblings directly under the scene root do not
    /// count, or any top-level door would claim a distant screen.
    fn is_click_box_of(&self, collider: &SceneEntityId, screen: &SceneEntityId) -> bool {
        let (Some(collider), Some(screen)) = (
            self.godot_dcl_scene.get_node_or_null_3d(collider),
            self.godot_dcl_scene.get_node_or_null_3d(screen),
        ) else {
            return false;
        };
        let collider = collider.clone().upcast::<Node>();
        let screen = screen.clone().upcast::<Node>();
        if collider.is_ancestor_of(&screen) || screen.is_ancestor_of(&collider) {
            return true;
        }
        let root = self.godot_dcl_scene.root_node_3d.clone().upcast::<Node>();
        match (collider.get_parent(), screen.get_parent()) {
            (Some(a), Some(b)) => a == b && a != root,
            _ => false,
        }
    }

    /// Any texture slot can carry a video. Only a playing one counts: a paused screen keeps the
    /// scene's own prompt (typically "Play Video").
    fn playing_video_of(&self, material: &DclMaterial) -> Option<Gd<DclVideoPlayer>> {
        material
            .get_textures()
            .into_iter()
            .flatten()
            .find_map(|texture| match &texture.source {
                DclSourceTex::VideoTexture(video_entity) => self
                    .video_players
                    .get(video_entity)
                    .filter(|player| player.bind().shows_running_video())
                    .cloned(),
                _ => None,
            })
    }
}

/// Distance from `from` to where the ray enters the mesh's bounds, if ahead of the origin.
/// `Aabb::intersect_ray` is a line test: a box behind the camera still returns its (negative)
/// intersection, so the hit is projected onto the ray instead.
fn mesh_bounds_hit_distance(mesh: &Gd<MeshInstance3D>, from: Vector3, dir: Vector3) -> Option<f32> {
    if !mesh.is_visible_in_tree() {
        return None;
    }
    let transform = mesh.get_global_transform();
    let inverse = transform.affine_inverse();
    let local_hit = mesh
        .get_aabb()
        .intersect_ray(inverse * from, inverse.basis * dir)?;
    let along_ray = (transform * local_hit - from).dot(dir);
    (along_ray > 0.0).then_some(along_ray)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inputs(list: &[(InputAction, bool)]) -> HashSet<(InputAction, bool)> {
        list.iter().copied().collect()
    }

    #[test]
    fn a_quick_press_and_release_on_a_screen_is_a_tap() {
        let start = Instant::now();
        let mut tap = ScreenTap::default();
        let press = inputs(&[(InputAction::IaPointer, true)]);
        let release = inputs(&[(InputAction::IaPointer, false)]);
        assert!(!tap.tapped_at(start, true, &press));
        assert!(tap.tapped_at(start + Duration::from_millis(300), true, &release));
        // The release is consumed: another one without a press is not a tap.
        assert!(!tap.tapped_at(start + Duration::from_millis(400), true, &release));
    }

    #[test]
    fn a_hold_or_a_press_that_leaves_the_screen_is_not_a_tap() {
        let start = Instant::now();
        let press = inputs(&[(InputAction::IaPointer, true)]);
        let release = inputs(&[(InputAction::IaPointer, false)]);

        let mut held = ScreenTap::default();
        held.tapped_at(start, true, &press);
        assert!(!held.tapped_at(start + TAP_MAX, true, &release));

        let mut moved = ScreenTap::default();
        moved.tapped_at(start, true, &press);
        moved.tapped_at(start, false, &HashSet::new());
        assert!(!moved.tapped_at(start, true, &release));
    }
}
