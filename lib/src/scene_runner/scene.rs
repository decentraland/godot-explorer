use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Instant,
};

use godot::{
    builtin::Vector3,
    obj::NewAlloc,
    prelude::{Gd, ToGodot},
};

use crate::{
    content::content_mapping::{ContentMappingAndUrl, ContentMappingAndUrlRef},
    dcl::{
        common::{SceneLogMessage, SceneTestResult},
        components::{
            internal_player_data::InternalPlayerData,
            material::{DclMaterial, DclSourceTex},
            proto_components::sdk::components::{
                common::RaycastHit, PbAnimator, PbAvatarBase, PbAvatarEmoteCommand,
                PbAvatarEquippedData, PbPlayerIdentityData, PbPointerEventsResult,
            },
            transform_and_parent::DclTransformAndParent,
            SceneEntityId,
        },
        crdt::{DirtyEntities, DirtyGosComponents, DirtyLwwComponents},
        scene_apis::RpcCall,
        DclScene, RendererResponse, SceneId,
    },
    godot_classes::{
        dcl_audio_source::DclAudioSource, dcl_audio_stream::DclAudioStream,
        dcl_locomotion_settings::DclLocomotionSettings, dcl_ui_control::DclUiControl,
        dcl_video_player::DclVideoPlayer, dcl_virtual_camera::DclVirtualCamera,
    },
    realm::scene_definition::SceneEntityDefinition,
};

use super::{
    components::{
        asset_load::AssetLoadState, avatar_cast::AvatarCast, avatar_movement::SceneMovement,
        gltf_node_modifiers::GltfNodeModifierState, particle_system::ParticleSystemItem,
        trigger_area::TriggerAreaState, tween::Tween,
    },
    godot_dcl_scene::GodotDclScene,
};

/// State for texture UV animation (used by TextureMove and TextureMoveContinuous tweens)
#[derive(Debug, Clone)]
pub struct TextureAnimation {
    /// Accumulated UV offset (for TMT_OFFSET mode)
    pub uv_offset: godot::builtin::Vector2,
    /// Accumulated UV scale multiplier (for TMT_TILING mode, starts at 1.0)
    pub uv_scale: godot::builtin::Vector2,
}

impl Default for TextureAnimation {
    fn default() -> Self {
        Self {
            uv_offset: godot::builtin::Vector2::ZERO,
            uv_scale: godot::builtin::Vector2::new(1.0, 1.0),
        }
    }
}

pub struct Dirty {
    pub waiting_process: bool,
    pub entities: DirtyEntities,
    pub lww_components: DirtyLwwComponents,
    pub gos_components: DirtyGosComponents,
    pub logs: Vec<SceneLogMessage>,
    pub renderer_response: Option<RendererResponse>,
    pub update_state: SceneUpdateState,
    pub rpc_calls: Vec<RpcCall>,
}

#[derive(PartialEq)]
pub enum SceneState {
    Alive,
    /// Marked for removal. Carries the time (in the SceneManager's `begin_time`
    /// clock, microseconds) at which the kill was requested, so `reap_dying_scenes`
    /// can force-terminate a scene that never manages to receive the kill signal.
    ToKill(i64),
    KillSignal(i64),
    Dead,
}

pub struct MaterialItem {
    pub dcl_mat: DclMaterial,
    pub weak_ref: godot::prelude::Variant,
    pub waiting_textures: bool,
    pub alive: bool,
}

#[derive(Debug)]
pub struct PartialIteratorState {
    pub current_index: usize,
    pub items: Vec<SceneEntityId>,
}

#[derive(Debug)]
pub enum SceneUpdateState {
    None,
    PrintLogs,
    DeletedEntities,
    Tween,
    TransformAndParent,
    VisibilityComponent,
    MeshRenderer,
    LightSource,
    ScenePointerEvents,
    Material,
    TextShape,
    Billboard,
    MeshCollider,
    GltfContainer,
    SyncGltfContainer,
    AssetLoad,
    SyncAssetLoad,
    GltfNodeModifiers,
    NftShape,
    Animator,
    AvatarShape,
    AvatarShapeEmoteCommand,
    AvatarNametag,
    Raycasts,
    AvatarAttach,
    SceneUi,
    VideoPlayer,
    AudioStream,
    AvatarModifierArea,
    AvatarLocomotionSettings,
    PhysicsCombinedForce,
    PhysicsCombinedImpulse,
    AvatarMovement,
    CameraModeArea,
    InputModifier,
    TouchScreenControls,
    SkyboxTime,
    Skybox,
    TriggerArea,
    VirtualCameras,
    AudioSource,
    ParticleSystem,
    ProcessRpcs,
    ComputeCrdtState,
    SendToThread,
    Processed,
}

impl SceneUpdateState {
    pub fn next(&self) -> Self {
        match self {
            Self::None => Self::PrintLogs,
            Self::PrintLogs => Self::DeletedEntities,
            Self::DeletedEntities => Self::Tween,
            Self::Tween => Self::TransformAndParent,
            Self::TransformAndParent => Self::VisibilityComponent,
            Self::VisibilityComponent => Self::MeshRenderer,
            Self::MeshRenderer => Self::LightSource,
            Self::LightSource => Self::ScenePointerEvents,
            Self::ScenePointerEvents => Self::Material,
            Self::Material => Self::TextShape,
            Self::TextShape => Self::Billboard,
            Self::Billboard => Self::MeshCollider,
            Self::MeshCollider => Self::GltfContainer,
            Self::GltfContainer => Self::SyncGltfContainer,
            Self::SyncGltfContainer => Self::AssetLoad,
            Self::AssetLoad => Self::SyncAssetLoad,
            Self::SyncAssetLoad => Self::GltfNodeModifiers,
            Self::GltfNodeModifiers => Self::NftShape,
            Self::NftShape => Self::Animator,
            Self::Animator => Self::AvatarShape,
            Self::AvatarShape => Self::AvatarShapeEmoteCommand,
            Self::AvatarShapeEmoteCommand => Self::AvatarNametag,
            Self::AvatarNametag => Self::Raycasts,
            Self::Raycasts => Self::VideoPlayer,
            Self::VideoPlayer => Self::AudioStream,
            Self::AudioStream => Self::AvatarModifierArea,
            Self::AvatarModifierArea => Self::AvatarLocomotionSettings,
            Self::AvatarLocomotionSettings => Self::PhysicsCombinedForce,
            Self::PhysicsCombinedForce => Self::PhysicsCombinedImpulse,
            Self::PhysicsCombinedImpulse => Self::AvatarMovement,
            Self::AvatarMovement => Self::CameraModeArea,
            Self::CameraModeArea => Self::InputModifier,
            Self::InputModifier => Self::TouchScreenControls,
            Self::TouchScreenControls => Self::SkyboxTime,
            Self::SkyboxTime => Self::Skybox,
            Self::Skybox => Self::TriggerArea,
            Self::TriggerArea => Self::VirtualCameras,
            Self::VirtualCameras => Self::AudioSource,
            Self::AudioSource => Self::ParticleSystem,
            Self::ParticleSystem => Self::AvatarAttach,
            Self::AvatarAttach => Self::SceneUi,
            Self::SceneUi => Self::ProcessRpcs,
            Self::ProcessRpcs => Self::ComputeCrdtState,
            Self::ComputeCrdtState => Self::SendToThread,
            Self::SendToThread => Self::Processed,
            Self::Processed => Self::Processed,
        }
    }
}

#[derive(Clone)]
pub enum SceneType {
    Parcel,
    Global(GlobalSceneType),
}

#[derive(Clone)]
pub enum GlobalSceneType {
    GlobalRealm,
    SmartWearable,
    PortableExperience,
}

#[derive(Default)]
pub struct SceneAvatarUpdates {
    pub internal_player_data: HashMap<SceneEntityId, InternalPlayerData>,
    pub transform: HashMap<SceneEntityId, Option<DclTransformAndParent>>,
    pub player_identity_data: HashMap<SceneEntityId, PbPlayerIdentityData>,
    pub avatar_base: HashMap<SceneEntityId, PbAvatarBase>,
    pub avatar_equipped_data: HashMap<SceneEntityId, PbAvatarEquippedData>,
    pub pointer_events_result: HashMap<SceneEntityId, Vec<PbPointerEventsResult>>,
    pub avatar_emote_command: HashMap<SceneEntityId, Vec<PbAvatarEmoteCommand>>,
    pub deleted_entities: HashSet<SceneEntityId>,
}

pub struct Scene {
    pub scene_id: SceneId,
    pub godot_dcl_scene: GodotDclScene,
    pub dcl_scene: DclScene,
    pub scene_entity_definition: Arc<SceneEntityDefinition>,
    pub tick_number: u32,

    pub state: SceneState,

    pub content_mapping: ContentMappingAndUrlRef,

    pub gltf_loading: HashSet<SceneEntityId>,
    /// Count of GLTF entities that started loading (for loading session tracking)
    pub gltf_loading_started_count: u32,
    /// Count of GLTF entities that finished loading (for loading session tracking)
    pub gltf_loading_finished_count: u32,
    /// Whether this scene has been reported as ready to the loading session
    pub loading_reported_ready: bool,
    pub pointer_events_result: Vec<(SceneEntityId, PbPointerEventsResult)>,
    pub trigger_area_results: Vec<(
        SceneEntityId,
        crate::dcl::components::proto_components::sdk::components::PbTriggerAreaResult,
    )>,
    pub continuos_raycast: HashSet<SceneEntityId>,
    /// One-shot raycasts for the next reply.
    pub pending_raycasts: HashSet<SceneEntityId>,
    /// Created by the first `RS_AVATAR` raycast.
    pub avatar_cast: Option<AvatarCast>,

    pub current_dirty: Dirty,
    pub enqueued_dirty: Vec<Dirty>,
    pub distance: f32,

    pub start_time: Instant,
    pub last_tick_us: i64,
    pub next_tick_us: i64,

    pub materials: HashMap<SceneEntityId, MaterialItem>,
    pub dirty_materials: bool,

    pub particle_systems: HashMap<SceneEntityId, ParticleSystemItem>,
    pub dirty_particle_systems: bool,
    /// Last particle-profile generation applied (see PARTICLE_PROFILE_GENERATION).
    pub particle_profile_generation: u32,

    pub scene_type: SceneType,
    pub audio_sources: HashMap<SceneEntityId, Gd<DclAudioSource>>,

    // Used by VideoPlayer and AudioStream
    pub audio_streams: HashMap<SceneEntityId, Gd<DclAudioStream>>,
    pub video_players: HashMap<SceneEntityId, Gd<DclVideoPlayer>>,

    // Tracks entities with livekit video players
    pub livekit_video_player_entities: HashSet<SceneEntityId>,

    pub avatar_scene_updates: SceneAvatarUpdates,
    // Entities whose `AvatarNametag` plate this scene currently draws. Plates live on
    // avatars shared with other scenes, so they have to be cleared explicitly.
    pub avatar_nametags: HashSet<SceneEntityId>,
    // Writes that landed before the target avatar existed, with their retry deadline.
    pub pending_avatar_nametags: HashMap<SceneEntityId, Instant>,
    // Whether this scene's plates are drawn; false while the player is elsewhere, which
    // forces a rescan of the component map on re-entry.
    pub avatar_nametags_synced: bool,
    pub scene_tests: HashMap<String, Option<SceneTestResult>>,
    pub scene_test_plan_received: bool,

    // Tween
    pub tweens: HashMap<SceneEntityId, Tween>,
    // Entities with active tweens or repeated transform writes — their colliders should be KINEMATIC
    pub kinematic_entities: HashSet<SceneEntityId>,
    // Entities that have had at least one transform applied (second write = movement)
    pub transform_initialized: HashSet<SceneEntityId>,
    // A scene that sends one non-finite transform normally sends many, every
    // frame. Latch so the rejection is logged once per scene, not per entity.
    pub warned_invalid_transform: bool,
    // Same latch for a UI tree past MAX_UI_TREE_DEPTH: the scene re-sends it every tick.
    pub warned_ui_depth: bool,
    // Texture animations (UV offset/scale) driven by TextureMove/TextureMoveContinuous tweens
    pub texture_animations: HashMap<SceneEntityId, TextureAnimation>,
    // Duplicated value to async-access the animator
    pub dup_animator: HashMap<SceneEntityId, PbAnimator>,

    // Trigger Areas
    pub trigger_areas: TriggerAreaState,

    // GltfNodeModifiers - state tracking for restoration
    pub gltf_node_modifier_states: HashMap<SceneEntityId, GltfNodeModifierState>,
    // Entities pending GltfNodeModifiers re-application after GLTF loads
    pub gltf_node_modifiers_pending: HashSet<SceneEntityId>,

    // AssetLoad (PBAssetLoad) - scene-driven asset pre-loading state
    pub asset_load: AssetLoadState,

    /// Last known player scene - used to detect when player enters/leaves this scene
    /// for trigger area activation. Initialized to invalid (-1) so first check detects transition.
    pub last_player_scene_id: SceneId,

    pub virtual_camera: Gd<DclVirtualCamera>,

    pub locomotion_settings: Gd<DclLocomotionSettings>,

    /// Continuous force from this scene's `PBPhysicsCombinedForce` on the player,
    /// in Godot world axes. Only sampled when this is the current parcel scene.
    pub active_external_force: Vector3,
    /// One-shot impulses from this scene's `PBPhysicsCombinedImpulse`, drained
    /// each physics tick by the player controller.
    pub pending_impulses: Vec<Vector3>,
    /// `AvatarMovement` of this scene and what `AvatarMovementInfo` tells it.
    pub movement: SceneMovement,

    pub paused: bool,

    // Deno/V8 memory statistics for this scene
    pub deno_memory_stats: Option<crate::dcl::DenoMemoryStats>,

    /// Number of consecutive frames where _process_scene returned false while waiting_process is true.
    /// Used to detect stuck scenes and force completion to unblock the scene thread.
    pub stuck_frames: u32,

    /// Frame-locked tick scheduling state (see frame_sync.rs).
    pub frame_sync: super::frame_sync::FrameSyncState,
    /// Tick timing for creators, the debug hub and the benchmark.
    pub tick_stats: super::tick_stats::SceneTickStats,
}

#[derive(Debug, Clone)]
pub struct GodotDclRaycastResult {
    pub scene_id: SceneId,
    pub entity_id: SceneEntityId,
    pub hit: RaycastHit,
}

#[derive(Debug)]
pub enum RaycastResult {
    SceneEntity(GodotDclRaycastResult),
    Avatar(godot::prelude::Gd<crate::godot_classes::dcl_avatar::DclAvatar>),
}

impl GodotDclRaycastResult {
    pub fn eq_key(a: &Option<GodotDclRaycastResult>, b: &Option<GodotDclRaycastResult>) -> bool {
        if a.is_some() && b.is_some() {
            let a = a.as_ref().unwrap();
            let b = b.as_ref().unwrap();
            a.scene_id == b.scene_id && a.entity_id == b.entity_id
        } else {
            a.is_none() && b.is_none()
        }
    }

    // pub fn get_hit(&self) -> RaycastHit {
    //     RaycastHit {
    //         // pub position: ::core::option::Option<super::super::super::common::Vector3>,
    //         // pub global_origin: ::core::option::Option<super::super::super::common::Vector3>,
    //         // pub direction: ::core::option::Option<super::super::super::common::Vector3>,
    //         // pub normal_hit: ::core::option::Option<super::super::super::common::Vector3>,
    //         // pub length: f32,
    //         // pub mesh_name: ::core::option::Option<::prost::alloc::string::String>,
    //         // pub entity_id: ::core::option::Option<u32>,
    //     }
    // }
}

static SCENE_ID_MONOTONIC_COUNTER: once_cell::sync::Lazy<std::sync::atomic::AtomicI32> =
    once_cell::sync::Lazy::new(Default::default);

impl Scene {
    pub fn new_id() -> SceneId {
        SceneId(SCENE_ID_MONOTONIC_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
    }

    /// The video player a screen entity shows: through its Material on a MeshRenderer, or
    /// through a GltfNodeModifiers material on one of its glTF nodes (the Genesis Plaza
    /// theatre). The source kind does not matter here: LiveKit streams, HLS/MP4 URLs and
    /// local files all end in one DclVideoPlayer per video entity.
    pub fn video_player_for_entity(&self, entity_id: &SceneEntityId) -> Option<Gd<DclVideoPlayer>> {
        if let Some(video_player) = self
            .materials
            .get(entity_id)
            .and_then(|item| self.video_player_for_dcl_material(&item.dcl_mat))
        {
            return Some(video_player);
        }
        // Video materials never leave `pending_materials`: they are re-bound every frame.
        self.gltf_node_modifier_states
            .get(entity_id)?
            .pending_materials
            .values()
            .find_map(|item| self.video_player_for_dcl_material(&item.dcl_material))
    }

    /// Nearest video screen along the ray, by its mesh bounds rather than a collider (most
    /// screens have none). Returns the distance from `ray_from` and the screen's player.
    pub fn video_screen_along_ray(
        &self,
        ray_from: godot::builtin::Vector3,
        ray_dir: godot::builtin::Vector3,
    ) -> Option<(f32, SceneEntityId, Gd<DclVideoPlayer>)> {
        use super::components::gltf_node_modifiers::{find_node_by_path, get_gltf_container};

        // Runs every physics tick: most scenes have no video, so they cost one check.
        if self.video_players.is_empty() {
            return None;
        }
        let mut nearest: Option<(f32, SceneEntityId, Gd<DclVideoPlayer>)> = None;
        let mut consider =
            |mesh: &Gd<godot::classes::MeshInstance3D>, entity_id: &SceneEntityId, video_player| {
                let Some(distance) = Self::mesh_bounds_hit_distance(mesh, ray_from, ray_dir) else {
                    return;
                };
                if nearest.as_ref().is_none_or(|(best, _, _)| distance < *best) {
                    nearest = Some((distance, *entity_id, video_player));
                }
            };

        for (entity_id, item) in self.materials.iter() {
            let Some(video_player) = self.video_player_for_dcl_material(&item.dcl_mat) else {
                continue;
            };
            let Some(node) = self.godot_dcl_scene.get_node_or_null_3d(entity_id) else {
                continue;
            };
            if let Some(mesh) =
                node.try_get_node_as::<godot::classes::MeshInstance3D>("MeshRenderer")
            {
                consider(&mesh, entity_id, video_player);
            }
        }

        for (entity_id, state) in self.gltf_node_modifier_states.iter() {
            let video_materials: Vec<(&String, Gd<DclVideoPlayer>)> = state
                .pending_materials
                .iter()
                .filter_map(|(key, item)| {
                    self.video_player_for_dcl_material(&item.dcl_material)
                        .map(|video_player| (key, video_player))
                })
                .collect();
            if video_materials.is_empty() {
                continue;
            }
            let Some(gltf_root) = self
                .godot_dcl_scene
                .get_node_or_null_3d(entity_id)
                .and_then(get_gltf_container)
                .and_then(|container| container.bind().get_gltf_resource())
            else {
                continue;
            };
            for (key, video_player) in video_materials {
                // Per-surface entries are keyed "<node path>:<surface index>".
                let node_path = match key.rsplit_once(':') {
                    Some((path, surface)) if surface.parse::<u32>().is_ok() => path,
                    _ => key.as_str(),
                };
                let Some(mesh) = find_node_by_path(&gltf_root, node_path)
                    .and_then(|node| node.try_cast::<godot::classes::MeshInstance3D>().ok())
                else {
                    continue;
                };
                consider(&mesh, entity_id, video_player);
            }
        }
        nearest
    }

    /// Whether `collider` is the click box of the video screen `screen`: a child or parent
    /// of it at any depth, or a sibling under a shared parent. Siblings directly under the
    /// scene root do not count, or any top-level door would claim a distant screen.
    pub fn is_click_box_of(&self, collider: &SceneEntityId, screen: &SceneEntityId) -> bool {
        let (Some(collider), Some(screen)) = (
            self.godot_dcl_scene.get_node_or_null_3d(collider),
            self.godot_dcl_scene.get_node_or_null_3d(screen),
        ) else {
            return false;
        };
        let collider = collider.clone().upcast::<godot::classes::Node>();
        let screen = screen.clone().upcast::<godot::classes::Node>();
        if collider.is_ancestor_of(&screen) || screen.is_ancestor_of(&collider) {
            return true;
        }
        let root = self
            .godot_dcl_scene
            .root_node_3d
            .clone()
            .upcast::<godot::classes::Node>();
        match (collider.get_parent(), screen.get_parent()) {
            (Some(a), Some(b)) => a == b && a != root,
            _ => false,
        }
    }

    /// Distance from `ray_from` to where the ray enters the mesh's bounds, if it does so
    /// ahead of the origin. gdext's `Aabb::intersect_ray` is a line test: a box behind the
    /// camera still returns its (negative) intersection, which `distance_to` would turn
    /// into a positive hit, so the hit is projected onto the ray instead.
    fn mesh_bounds_hit_distance(
        mesh: &Gd<godot::classes::MeshInstance3D>,
        ray_from: godot::builtin::Vector3,
        ray_dir: godot::builtin::Vector3,
    ) -> Option<f32> {
        if !mesh.is_visible_in_tree() {
            return None;
        }
        let transform = mesh.get_global_transform();
        let inverse = transform.affine_inverse();
        let local_hit = mesh
            .get_aabb()
            .intersect_ray(inverse * ray_from, inverse.basis * ray_dir)?;
        let along_ray = (transform * local_hit - ray_from).dot(ray_dir);
        (along_ray > 0.0).then_some(along_ray)
    }

    /// Every texture slot can carry a video (albedo, alpha, emissive, normal). Only a playing
    /// video counts: a paused screen keeps the scene's own prompt (typically "Play Video").
    fn video_player_for_dcl_material(&self, material: &DclMaterial) -> Option<Gd<DclVideoPlayer>> {
        let textures = match material {
            DclMaterial::Unlit(unlit) => vec![&unlit.texture, &unlit.alpha_texture],
            DclMaterial::Pbr(pbr) => vec![
                &pbr.texture,
                &pbr.alpha_texture,
                &pbr.emissive_texture,
                &pbr.bump_texture,
            ],
        };
        textures
            .into_iter()
            .flatten()
            .find_map(|texture| match &texture.source {
                DclSourceTex::VideoTexture(video_entity_id) => self
                    .video_players
                    .get(video_entity_id)
                    .filter(|video_player| video_player.bind().is_playing())
                    .cloned(),
                _ => None,
            })
    }

    pub fn new(
        scene_id: SceneId,
        scene_entity_definition: Arc<SceneEntityDefinition>,
        dcl_scene: DclScene,
        content_mapping: ContentMappingAndUrlRef,
        scene_type: SceneType,
        parent_ui_node: Gd<DclUiControl>,
    ) -> Self {
        let godot_dcl_scene =
            GodotDclScene::new(scene_entity_definition.clone(), &scene_id, parent_ui_node);

        Self {
            scene_id,
            tick_number: 0,
            godot_dcl_scene,
            scene_entity_definition,
            dcl_scene,
            state: SceneState::Alive,

            content_mapping,
            current_dirty: Dirty {
                waiting_process: true,
                entities: DirtyEntities::default(),
                lww_components: DirtyLwwComponents::default(),
                gos_components: DirtyGosComponents::default(),
                logs: Vec::new(),
                renderer_response: None,
                update_state: SceneUpdateState::None,
                rpc_calls: Vec::new(),
            },
            enqueued_dirty: Vec::new(),
            distance: 0.0,
            next_tick_us: 0,
            last_tick_us: 0,
            gltf_loading: HashSet::new(),
            gltf_loading_started_count: 0,
            gltf_loading_finished_count: 0,
            loading_reported_ready: false,
            pointer_events_result: Vec::new(),
            trigger_area_results: Vec::new(),
            continuos_raycast: HashSet::new(),
            pending_raycasts: HashSet::new(),
            avatar_cast: None,
            start_time: Instant::now(),
            materials: HashMap::new(),
            dirty_materials: false,
            particle_systems: HashMap::new(),
            dirty_particle_systems: false,
            particle_profile_generation:
                crate::scene_runner::components::particle_system::current_particle_profile_generation(),
            audio_sources: HashMap::new(),
            audio_streams: HashMap::new(),
            video_players: HashMap::new(),
            livekit_video_player_entities: HashSet::new(),
            scene_type,
            avatar_scene_updates: Default::default(),
            avatar_nametags: HashSet::new(),
            pending_avatar_nametags: HashMap::new(),
            avatar_nametags_synced: false,
            scene_tests: HashMap::new(),
            scene_test_plan_received: false,
            tweens: HashMap::new(),
            kinematic_entities: HashSet::new(),
            transform_initialized: HashSet::new(),
            warned_invalid_transform: false,
            warned_ui_depth: false,
            texture_animations: HashMap::new(),
            dup_animator: HashMap::new(),
            trigger_areas: TriggerAreaState::default(),
            gltf_node_modifier_states: HashMap::new(),
            gltf_node_modifiers_pending: HashSet::new(),
            asset_load: AssetLoadState::default(),
            last_player_scene_id: SceneId(-1), // Sentinel: never matches real scene IDs
            paused: false,
            virtual_camera: Default::default(),
            locomotion_settings: Default::default(),
            active_external_force: Vector3::ZERO,
            pending_impulses: Vec::new(),
            movement: Default::default(),
            deno_memory_stats: None,
            stuck_frames: 0,
            frame_sync: Default::default(),
            tick_stats: Default::default(),
        }
    }

    /// An output from the scene thread is stored and its apply states have not
    /// all run yet.
    pub fn has_unapplied_output(&self) -> bool {
        self.current_dirty.waiting_process
            && !matches!(
                self.current_dirty.update_state,
                SceneUpdateState::ComputeCrdtState
                    | SceneUpdateState::SendToThread
                    | SceneUpdateState::Processed
            )
    }

    /// The current output is fully applied; only the reply to the scene thread
    /// remains (`ComputeCrdtState` -> `SendToThread`).
    pub fn is_ready_to_reply(&self) -> bool {
        self.current_dirty.waiting_process
            && matches!(
                self.current_dirty.update_state,
                SceneUpdateState::ComputeCrdtState | SceneUpdateState::SendToThread
            )
    }

    pub fn min_distance(&self, parcel_position: &godot::prelude::Vector2i) -> (f32, bool) {
        let diff = self.scene_entity_definition.get_base_parcel() - *parcel_position;
        let mut distance_squared = diff.x * diff.x + diff.y * diff.y;
        for parcel in self.scene_entity_definition.get_parcels() {
            let diff = *parcel - *parcel_position;
            distance_squared = distance_squared.min(diff.x * diff.x + diff.y * diff.y);
        }
        ((distance_squared as f32).sqrt(), distance_squared == 0)
    }

    pub fn unsafe_default() -> Self {
        let scene_entity_definition = Arc::new(SceneEntityDefinition::default());
        let scene_id = Scene::new_id();
        let dcl_scene = DclScene::spawn_new_test_scene(scene_id);
        let godot_dcl_scene = GodotDclScene::new(
            scene_entity_definition.clone(),
            &scene_id,
            DclUiControl::new_alloc(),
        );

        Self {
            scene_id,
            godot_dcl_scene,
            tick_number: 0,
            scene_entity_definition,
            dcl_scene,
            state: SceneState::Alive,
            enqueued_dirty: Vec::new(),
            content_mapping: Arc::new(ContentMappingAndUrl::new()),
            current_dirty: Dirty {
                waiting_process: true,
                entities: DirtyEntities::default(),
                lww_components: DirtyLwwComponents::default(),
                gos_components: DirtyGosComponents::default(),
                logs: Vec::new(),
                renderer_response: None,
                update_state: SceneUpdateState::None,
                rpc_calls: Vec::new(),
            },
            distance: 0.0,
            next_tick_us: 0,
            last_tick_us: 0,
            gltf_loading: HashSet::new(),
            gltf_loading_started_count: 0,
            gltf_loading_finished_count: 0,
            loading_reported_ready: false,
            pointer_events_result: Vec::new(),
            trigger_area_results: Vec::new(),
            continuos_raycast: HashSet::new(),
            pending_raycasts: HashSet::new(),
            avatar_cast: None,
            start_time: Instant::now(),
            materials: HashMap::new(),
            dirty_materials: false,
            particle_systems: HashMap::new(),
            dirty_particle_systems: false,
            particle_profile_generation:
                crate::scene_runner::components::particle_system::current_particle_profile_generation(),
            scene_type: SceneType::Parcel,
            audio_sources: HashMap::new(),
            audio_streams: HashMap::new(),
            video_players: HashMap::new(),
            livekit_video_player_entities: HashSet::new(),
            avatar_scene_updates: Default::default(),
            avatar_nametags: HashSet::new(),
            pending_avatar_nametags: HashMap::new(),
            avatar_nametags_synced: false,
            scene_tests: HashMap::new(),
            scene_test_plan_received: false,
            tweens: HashMap::new(),
            kinematic_entities: HashSet::new(),
            transform_initialized: HashSet::new(),
            warned_invalid_transform: false,
            warned_ui_depth: false,
            texture_animations: HashMap::new(),
            dup_animator: HashMap::new(),
            trigger_areas: TriggerAreaState::default(),
            gltf_node_modifier_states: HashMap::new(),
            gltf_node_modifiers_pending: HashSet::new(),
            asset_load: AssetLoadState::default(),
            last_player_scene_id: SceneId(-1), // Sentinel: never matches real scene IDs
            paused: false,
            virtual_camera: Default::default(),
            locomotion_settings: Default::default(),
            active_external_force: Vector3::ZERO,
            pending_impulses: Vec::new(),
            movement: Default::default(),
            deno_memory_stats: None,
            stuck_frames: 0,
            frame_sync: Default::default(),
            tick_stats: Default::default(),
        }
    }

    pub fn register_livekit_video_player(&mut self, entity_id: SceneEntityId) {
        self.livekit_video_player_entities.insert(entity_id);
        tracing::debug!(
            "Registered livekit video player entity {}",
            entity_id.as_i32()
        );
    }

    pub fn process_livekit_video_frame(&mut self, width: u32, height: u32, data: &[u8]) {
        use crate::godot_classes::dcl_video_player::VIDEO_STATE_PLAYING;
        use crate::scene_runner::components::video_player::update_video_texture_from_livekit;
        use godot::classes::Time;
        use godot::prelude::*;

        let current_time = Time::singleton().get_ticks_msec() as f64 / 1000.0;

        // Send video frames to all registered livekit video players
        for entity_id in self.livekit_video_player_entities.clone() {
            if let Some(video_player) = self.video_players.get_mut(&entity_id) {
                // Always update last_frame_time so timeout detection works
                video_player.set("last_frame_time", &current_time.to_variant());

                // Check if the scene SDK has paused this player
                let is_playing: bool = video_player
                    .get("_is_playing")
                    .try_to::<bool>()
                    .unwrap_or(true);

                if is_playing {
                    // Detect stream resuming after a gap — clear stale audio buffer
                    let prev_state: i32 =
                        video_player.get("video_state").try_to::<i32>().unwrap_or(0);
                    if prev_state != VIDEO_STATE_PLAYING {
                        video_player.call("clear_audio_buffer", &[]);
                    }

                    // Update the texture only when playing
                    if let Some(node) = self.godot_dcl_scene.get_godot_entity_node_mut(&entity_id) {
                        if let Some(vp_data) = &mut node.video_player_data {
                            update_video_texture_from_livekit(vp_data, width, height, data);
                        }
                    }

                    // Update state to PLAYING
                    video_player.set("video_state", &VIDEO_STATE_PLAYING.to_variant());
                    video_player.set("video_length", &(-1.0_f64).to_variant());
                }
                // When paused: texture keeps the last frame, state stays as-is
            }
        }
    }

    pub fn init_livekit_audio(
        &mut self,
        sample_rate: u32,
        num_channels: u32,
        samples_per_channel: u32,
    ) {
        tracing::debug!(
            "Livekit audio initialized: sample_rate={}, channels={}, samples_per_channel={}",
            sample_rate,
            num_channels,
            samples_per_channel
        );

        // Configure the AudioStreamGenerator with the correct sample rate for all livekit video players
        for entity_id in self.livekit_video_player_entities.clone() {
            if let Some(video_player) = self.video_players.get_mut(&entity_id) {
                video_player.call(
                    "init_livekit_audio",
                    &[
                        sample_rate.to_variant(),
                        num_channels.to_variant(),
                        samples_per_channel.to_variant(),
                    ],
                );
            }
        }
    }

    pub fn process_livekit_audio_frame(&mut self, frame: godot::prelude::PackedVector2Array) {
        use godot::prelude::*;

        // Send audio frames to all registered livekit video players
        for entity_id in self.livekit_video_player_entities.clone() {
            if let Some(video_player) = self.video_players.get_mut(&entity_id) {
                // Skip audio when paused to avoid buffer accumulation
                let is_playing: bool = video_player
                    .get("_is_playing")
                    .try_to::<bool>()
                    .unwrap_or(true);

                if is_playing {
                    video_player.call("stream_buffer", &[frame.to_variant()]);
                }
            }
        }
    }

    /// Cleanup all scene resources before destruction.
    /// This ensures all Godot nodes are properly freed and references are cleared.
    pub fn cleanup(&mut self) {
        // Free audio sources
        for (_, mut audio_source) in self.audio_sources.drain() {
            audio_source.queue_free();
        }

        // Free particle systems
        for (_, item) in self.particle_systems.drain() {
            let mut node = item.node;
            node.queue_free();
        }

        // Free audio streams
        for (_, mut audio_stream) in self.audio_streams.drain() {
            audio_stream.queue_free();
        }

        // Free video players
        for (_, mut video_player) in self.video_players.drain() {
            video_player.queue_free();
        }

        // Virtual camera is RefCounted, no need to queue_free - it's freed when references drop
        // Just clear it to drop the reference
        self.virtual_camera.bind_mut().clear();

        // Clear other collections
        self.gltf_loading.clear();
        self.materials.clear();
        self.tweens.clear();
        self.dup_animator.clear();
        self.livekit_video_player_entities.clear();

        // Cleanup godot_dcl_scene (frees all entity nodes and root nodes)
        self.godot_dcl_scene.cleanup();
    }
}
