use crate::{
    content::content_mapping::DclContentMappingAndUrl,
    dcl::{
        common::{is_scene_log_enabled, is_scene_perf_warnings_enabled, SceneLogLevel},
        components::{
            internal_player_data::InternalPlayerData,
            proto_components::{
                common::BorderRect,
                sdk::components::{
                    common::{InputAction, InteractionType, PointerEventType, RaycastHit},
                    EmoteState, PbAvatarEmoteCommand, PbPrimaryPointerInfo, PbUiCanvasInformation,
                    PointerType,
                },
            },
            SceneEntityId,
        },
        DclScene, DclSceneRealmData, RendererResponse, SceneId, SceneResponse, SpawnDclSceneData,
    },
    godot_classes::{
        dcl_avatar::DclAvatar, dcl_camera_3d::DclCamera3D, dcl_global::DclGlobal,
        dcl_locomotion_settings::DclLocomotionSettings, dcl_player_movement::DclPlayerMovement,
        dcl_ui_control::DclUiControl, dcl_virtual_camera::DclVirtualCamera,
        rpc_sender::take_and_compare_snapshot_response::DclRpcSenderTakeAndCompareSnapshotResponse,
        JsonGodotClass,
    },
    realm::dcl_scene_entity_definition::DclSceneEntityDefinition,
    tools::network_inspector::NETWORK_INSPECTOR_ENABLE,
};
use godot::{
    classes::{
        control::{LayoutPreset, MouseFilter},
        node::AutoTranslateMode,
        notify::NodeNotification,
        PhysicsRayQueryParameters3D,
    },
    prelude::*,
};
use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    sync::atomic::{AtomicU32, Ordering},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::mpsc::error::TrySendError;

use super::{
    components::{
        avatar_movement::MovementFrame,
        pointer_events::{
            entity_player_distance, event_info_in_range, find_active_proximity_entity,
            get_entity_pointer_event, pointer_events_system,
        },
        trigger_area::collect_trigger_area_events,
    },
    frame_sync::{
        SceneFrameSyncCollector, COLLECT_SAFETY_MARGIN_US, FOREGROUND_APPLY_BUDGET_US,
        FOREGROUND_STUCK_FRAMES_THRESHOLD, FRAME_SYNC_WAIT_US, PERF_WARNING_CHECK_FRAMES,
        PERF_WARNING_MIN_INTERVAL_SECS, PERF_WARNING_MISSED_PCT,
        SCENE_MANAGER_KICK_PROCESS_PRIORITY, SCENE_NOT_RESPONDING_TIMEOUT_SECS,
    },
    input::InputState,
    loading_funnel::{LoadingBeginContext, LoadingFunnel},
    loading_session::{LoadingPhase, LoadingSession},
    player_movement::PlayerMovement,
    pool_manager::PoolManager,
    scene::{
        Dirty, GlobalSceneType, GodotDclRaycastResult, RaycastResult, Scene, SceneState, SceneType,
        SceneUpdateState,
    },
    update_scene::_process_scene,
};

// Deriving GodotClass makes the class available to Godot
#[derive(GodotClass)]
#[class(base=Node)]
pub struct SceneManager {
    base: Base<Node>,

    #[var]
    base_ui: Gd<DclUiControl>,

    ui_canvas_information: PbUiCanvasInformation,
    // Where scenes may draw interactive UI (safe rect minus the chat column).
    interactable_area: Rect2i,
    // Safe rect: device safe area + the HUD margins, WITHOUT the chat column.
    safe_area: Rect2i,

    pub(super) scenes: HashMap<SceneId, Scene>,

    // The Player (avatar/body) dies with the Explorer on teardown while the
    // SceneManager autoload survives. Nullable + validity-filtered getters so a
    // property read in that window returns null instead of panicking on the
    // freed instance (GODOT-EXPLORER-1DY family) — a plain #[var] getter would
    // panic before any GDScript is_instance_valid() check could run.
    #[var(get = get_player_avatar_node, set = set_player_avatar_node)]
    player_avatar_node: Option<Gd<Node3D>>,

    #[var(get = get_player_body_node, set = set_player_body_node)]
    player_body_node: Option<Gd<Node3D>>,

    #[var]
    console: Callable,

    #[var]
    cursor_position: Vector2,

    #[var]
    raycast_use_cursor_position: bool,

    // Cached center position of viewport for raycasting
    viewport_center: Vector2,
    // Screen point of the HUD crosshair (issue #2709). Set per-frame from GDScript
    // on mobile — where the crosshair rides above the avatar in third person — so
    // interaction raycasts aim where the crosshair is drawn. None on desktop/XR,
    // where the crosshair stays at the viewport center.
    crosshair_screen_point: Option<Vector2>,
    // RIDs the pointer raycast must never hit: the local player's own colliders
    // (body + avatar subtree), pushed once by player.gd on ready. Needed because
    // the third-person avatar is centered on screen (issue #2709) — the ray from
    // the camera would strike it otherwise.
    pointer_raycast_exclude: Array<Rid>,
    // Previous frame screen point, used to compute PrimaryPointerInfo screen_delta
    last_cursor_position: Vector2,
    // Cached raycast query for performance
    cached_raycast_query: Gd<PhysicsRayQueryParameters3D>,

    player_position: Vector2i,
    pub(super) current_parcel_scene_id: SceneId,
    last_current_parcel_scene_id: SceneId,

    thread_sender_to_main: std::sync::mpsc::SyncSender<SceneResponse>,
    main_receiver_from_thread: std::sync::mpsc::Receiver<SceneResponse>,

    total_time_seconds_time: f32,
    pause: bool,
    pub(super) begin_time: Instant,
    sorted_scene_ids: Vec<SceneId>,
    dying_scene_ids: Vec<SceneId>,
    crashed_scene_ids: Vec<SceneId>,
    global_scene_ids: Vec<SceneId>,
    // Scenes (of any type) that died without going through the kill handshake,
    // with the best reason known at that point. Consumed by
    // finalize_scene_removal to emit `scene_crash_report`; crashed_scene_ids
    // above stays Parcel-only because it drives the crash modal.
    abnormal_exits: HashMap<SceneId, String>,

    // Graceful memory management (issue #2002). Frames to wait after a
    // memory-pressure kill before acting again, so freed memory is reflected.
    memory_settle_frames: i32,
    // Latched while a low-memory warning we triggered is on screen, so we don't
    // re-emit it every frame. Cleared once pressure recovers (level back to OK).
    memory_modal_active: bool,
    // Set when the user chose "Continue anyway" on the low-memory warning: from
    // then on we stop warning and let the scene run (with verbose memory logging)
    // so we can observe how far it gets before an eventual OOM. Session-scoped.
    memory_warning_dismissed: bool,

    pub(super) input_state: InputState,
    // Entity currently in the "active hover" state (raycast target AND within its
    // interaction range), with the hit captured when it became active. Drives cursor
    // HOVER_ENTER/LEAVE so they respond to distance changes, not just target changes.
    last_hover_entity: Option<GodotDclRaycastResult>,
    last_proximity_entity: Option<(SceneId, SceneEntityId)>,

    #[var]
    pointer_tooltips: VarArray,

    // Entity under the crosshair that should show the hover highlight (outline),
    // or null. Read from GDScript on the pointer_tooltip_changed signal.
    #[var]
    highlighted_entity: Option<Gd<Node3D>>,

    // Stored as InstanceId, not Gd<DclAvatar>: the underlying Node3D may be freed
    // between physics ticks (despawn, scene unload, teleport).
    last_avatar_under_crosshair: Option<InstanceId>,

    // Track when pointer was pressed on avatar for click-and-release mechanism
    avatar_pointer_press_time: Option<Instant>,
    // Same press→release window as the passport, for a video screen under the crosshair.
    video_pointer_press_time: Option<Instant>,
    // Origin and unit direction of this tick's pointer ray, for the video-screen bounds test.
    pointer_ray: Option<(Vector3, Vector3)>,

    // Global pool manager for all scene resources (physics areas, etc.)
    // Uses RefCell because we need interior mutability while iterating scenes
    pool_manager: RefCell<PoolManager>,

    // Loading session tracking
    current_loading_session: Option<LoadingSession>,
    next_session_id: u64,

    // Loading funnel: pure per-load accumulator emitted as a single Segment "Loading Event".
    // Fed from the loading-session lifecycle below plus a few GDScript push-calls
    // (loading_begin_episode / loading_end_episode / loading_mark_* / loading_realm_change_failed).
    loading_funnel: LoadingFunnel,

    // Benchmark toggles (issue #1862). Set by gp_benchmark_runner.gd from
    // godot/bench/genesis_plaza.config.json before scenes start ticking.
    #[var(get, set)]
    bench_disable_tweens: bool,
    #[var(get, set)]
    bench_disable_transforms: bool,

    // Frame-locked scene ticks (frame_sync.rs). Frame slot in milliseconds: the
    // collect phase waits for the foreground scenes' output only within what is
    // left of it (collect_deadline). -1 = auto (one frame at the effective fps),
    // 0 = never wait (scene tests, benchmarks).
    #[var(get, set = set_frame_sync_tick_budget_ms)]
    frame_sync_tick_budget_ms: f32,
    // Scene tests hard-block the scene thread (snapshot op); the wait stays off.
    frame_sync_wait_forced_off: bool,
    // Kick timestamp of the current frame; None when no kick ran (paused, no player).
    frame_kick_start: Option<Instant>,
    // Renderer state captured by this frame's kick, reused by the collect apply.
    frame_ctx: Option<FrameContext>,
    // Foreground apply time already spent this frame (kick + collect), µs.
    frame_apply_spent_us: i64,
    frame_sync_stats: FrameSyncStats,

    pub(super) player_movement: PlayerMovement,
}

/// Renderer state captured once per frame at the kick and handed to every scene
/// processed in that frame (kick replies and collect applies alike).
#[derive(Clone)]
struct FrameContext {
    player_global_transform: Transform3D,
    camera_global_transform: Transform3D,
    camera_mode: i32,
    primary_pointer_info: Option<PbPrimaryPointerInfo>,
    frames_count: u64,
    movement: Option<MovementFrame>,
}

/// Whole-runner frame-sync counters (see `get_frame_sync_stats`).
#[derive(Default)]
struct FrameSyncStats {
    frames: u64,
    frames_with_wait: u64,
    frames_missed: u64,
    wait_total_us: u64,
    last_frame_wait_us: u64,
    last_frame_missed: u32,
    foreground: Vec<SceneId>,
}

// This value is the current global tick number, is used for marking the cronolgy of lamport timestamp
pub static GLOBAL_TICK_NUMBER: AtomicU32 = AtomicU32::new(0);
pub static GLOBAL_TIMESTAMP: AtomicU32 = AtomicU32::new(0);

const MAX_TIME_PER_SCENE_TICK_US: i64 = 8333; // 50% of update time at 60fps
const MIN_TIME_TO_PROCESS_SCENE_US: i64 = 2083; // 25% of max_time_per_scene_tick_us (4 scenes per frame)

// Frames to wait after a memory-pressure kill before acting again (~1.5s at
// 60fps), so the scene thread can tear down and Godot/GPU memory is reclaimed
// before we measure pressure again. See `handle_memory_pressure`.
const MEMORY_SETTLE_FRAMES: i32 = 90;
/// Reach of the crosshair/cursor ray, for both the physics raycast and the video-screen test.
const POINTER_RAY_LENGTH: f32 = 100.0;
/// How far a video screen can be for the focus-mode prompt. Wider than the 10 m passport
/// range because event screens are large and watched from a distance.
const VIDEO_FOCUS_MAX_DISTANCE: f32 = 30.0;
/// A pointer collider this close in front of a video screen's surface is its click box
/// (scenes size the collider separately when the model is scaled), so it is claimed too.
/// A deeper box is claimed when its entity is related to the screen's
/// (`Scene::is_click_box_of`).
const VIDEO_CLICK_BOX_TOLERANCE: f32 = 0.25;

const EXIT_WITHOUT_KILL_SIGNAL: &str = "scene thread exited without kill signal";
const CRDT_STATE_POISONED: &str = "scene CRDT state poisoned by a renderer panic";
const MAX_CRASH_REASON_CHARS: usize = 512;

/// Single-line, bounded head of a crash reason. Scene runtimes throw whatever
/// the content wants, including multi-KB JS stacks, and Sentry's tag and
/// message limits are small; the bound lives here so GDScript never sees the
/// raw payload.
fn crash_reason_summary(raw: &str) -> String {
    raw.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_CRASH_REASON_CHARS)
        .collect()
}

/// Payload of the `scene_crash_report` signal, captured while the `Scene` is
/// still around (its definition is gone from the runner by the time GDScript
/// hears `scene_killed` / `scene_crashed`).
struct SceneCrashReport {
    scene_id: SceneId,
    entity_id: String,
    title: String,
    base_parcel: Vector2i,
    reason: String,
    uptime_s: i32,
}

impl SceneCrashReport {
    fn from_scene(scene: &Scene, reason: &str) -> Self {
        let definition = &scene.scene_entity_definition;
        Self {
            scene_id: scene.scene_id,
            entity_id: definition.id.clone(),
            title: definition.get_title(),
            base_parcel: definition.get_base_parcel(),
            reason: crash_reason_summary(reason),
            uptime_s: scene.start_time.elapsed().as_secs().min(i32::MAX as u64) as i32,
        }
    }
}

#[godot_api]
impl SceneManager {
    #[signal]
    fn scene_spawned(scene_id: i32, entity_id: GString);

    #[signal]
    fn scene_killed(scene_id: i32, entity_id: GString);

    #[signal]
    fn scene_crashed(scene_id: i32, entity_id: GString);

    /// Emitted right after `scene_crashed` for every abnormal scene exit, parcel
    /// or global: JS thread panic, runtime error, or a thread that ended without
    /// a kill signal. Carries what Sentry needs to file the death as its own
    /// issue while the definition is still in hand (consumed by SentrySeeder).
    /// `reason` is single-line and bounded (see `crash_reason_summary`).
    #[signal]
    fn scene_crash_report(
        scene_id: i32,
        entity_id: GString,
        title: GString,
        base_parcel: Vector2i,
        reason: GString,
        uptime_s: i32,
    );

    /// Emitted when the background memory monitor detects critical pressure and
    /// there is no farther scene left to evict (only the current parcel +
    /// globals remain). Instead of killing the scene unilaterally, GDScript shows
    /// a warning modal letting the user "Continue anyway" or go "Back to
    /// Discover". Emitted once per pressure episode (issue #2002).
    #[signal]
    fn low_memory_warning(scene_id: i32, entity_id: GString, footprint_mb: i32, available_mb: i32);

    // Loading session signals
    #[signal]
    fn loading_started(session_id: i64, expected_count: i32);

    #[signal]
    fn loading_phase_changed(phase: GString);

    #[signal]
    fn loading_progress(percent: f32, ready: i32, total: i32);

    #[signal]
    fn loading_complete(session_id: i64);

    #[signal]
    fn loading_timeout(session_id: i64);

    #[signal]
    fn loading_cancelled(session_id: i64);

    // Testing a comment for the API
    #[func]
    fn start_scene(
        &mut self,
        local_main_js_file_path: GString,
        local_main_crdt_file_path: GString,
        dcl_scene_entity_definition: Gd<DclSceneEntityDefinition>,
        inspect: bool,
    ) -> i32 {
        // base_ui dies with the Explorer (sign-out / return-to-discover / realm
        // change), and a cache-hot scene load can resolve before the next
        // explorer._ready() -> recreate_base_ui(). Cloning the freed control
        // below would panic and abort the spawn (GODOT-EXPLORER-1DY / -1E0), so
        // recreate eagerly; a later recreate_base_ui() is harmless because scene
        // UI roots only attach to the *current* base_ui.
        if !self.base_ui.is_instance_valid() {
            tracing::warn!("start_scene: base_ui was freed (explorer teardown) — recreating");
            self.recreate_base_ui();
        }

        let scene_entity_definition = dcl_scene_entity_definition.bind().get_ref();

        let content_mapping = scene_entity_definition.content_mapping.clone();
        let scene_type = if scene_entity_definition.is_global {
            SceneType::Global(GlobalSceneType::GlobalRealm)
        } else {
            SceneType::Parcel
        };

        let dcl_global = DclGlobal::singleton();

        let new_scene_id = Scene::new_id();
        let signal_data = (new_scene_id, scene_entity_definition.id.clone());
        let testing_mode_active = dcl_global.bind().testing_scene_mode;
        let fixed_skybox_time = dcl_global.bind().fixed_skybox_time;
        let ethereum_provider = dcl_global.bind().ethereum_provider.clone();
        let ephemeral_wallet = DclGlobal::singleton()
            .bind()
            .player_identity
            .bind()
            .try_get_ephemeral_auth_chain();

        let realm = dcl_global.bind().realm.clone();
        let realm = realm.bind();
        let realm_name = realm.get_realm_name().to_string();
        let base_url = realm.get_realm_url().to_string();
        let network_id = realm.get_network_id();

        let is_preview = dcl_global.bind().get_preview_mode();
        let should_debug = dcl_global.bind().scene_inspector_active;

        let comms_adapter = dcl_global
            .bind()
            .comms
            .bind()
            .get_current_adapter_conn_str()
            .to_string();

        let network_inspector = dcl_global.bind().get_network_inspector();
        let network_inspector_sender =
            if NETWORK_INSPECTOR_ENABLE.load(std::sync::atomic::Ordering::Relaxed) {
                Some(network_inspector.bind().get_sender())
            } else {
                None
            };

        // The SDK expects only the origin (protocol://hostname) without path or trailing /
        let base_url = url::Url::parse(&base_url)
            .map(|u| u.origin().ascii_serialization())
            .unwrap_or(base_url);

        let dcl_scene = DclScene::spawn_new_js_dcl_scene(SpawnDclSceneData {
            scene_id: new_scene_id,
            scene_entity_definition: scene_entity_definition.clone(),
            local_main_js_file_path: local_main_js_file_path.to_string(),
            local_main_crdt_file_path: local_main_crdt_file_path.to_string(),
            content_mapping: content_mapping.clone(),
            thread_sender_to_main: self.thread_sender_to_main.clone(),
            testing_mode: testing_mode_active,
            fixed_skybox_time,
            ethereum_provider,
            ephemeral_wallet,
            realm_info: DclSceneRealmData {
                base_url,
                realm_name,
                network_id,
                comms_adapter,
                is_preview,
            },
            inspect,
            network_inspector_sender,
            should_debug,
        });

        let mut new_scene = Scene::new(
            new_scene_id,
            scene_entity_definition,
            dcl_scene,
            content_mapping.clone(),
            scene_type.clone(),
            self.base_ui.clone(),
        );
        new_scene.frame_sync.watchdog_exempt = inspect;

        self.base_mut().add_child(
            &new_scene
                .godot_dcl_scene
                .root_node_3d
                .clone()
                .upcast::<Node>(),
        );

        if let SceneType::Global(_) = scene_type {
            self.base_ui.add_child(
                &new_scene
                    .godot_dcl_scene
                    .root_node_ui
                    .clone()
                    .upcast::<Node>(),
            );
        }

        self.scenes.insert(new_scene.dcl_scene.scene_id, new_scene);
        self.sorted_scene_ids.push(new_scene_id);

        // Update global scene cache
        if let SceneType::Global(_) = scene_type {
            self.global_scene_ids.push(new_scene_id);
        }

        self.compute_scene_distance();

        // Report to loading session that this scene was spawned (with 0 expected assets initially)
        // The expected assets will be updated as GLTF containers are created
        if let Some(session) = &mut self.current_loading_session {
            session.report_scene_spawned(new_scene_id, 0);
        }
        // Loading funnel: first scene spawned is a funnel milestone.
        self.loading_funnel.on_scene_spawned(Instant::now());

        self.base_mut().call_deferred(
            "emit_signal",
            &[
                "scene_spawned".to_variant(),
                signal_data.0 .0.to_variant(),
                signal_data.1.to_variant(),
            ],
        );
        new_scene_id.0
    }

    /// Recreate the base_ui DclUiControl node.
    /// Must be called at the start of explorer._ready() because the previous base_ui
    /// is freed when the Explorer scene is torn down (change_scene_to_file/logout),
    /// leaving SceneManager with a dangling Gd<DclUiControl> reference.
    #[func]
    fn recreate_base_ui(&mut self) {
        if self.base_ui.is_instance_valid() {
            self.base_ui.clone().free();
        }
        let mut base_ui = DclUiControl::new_alloc();
        base_ui.set_anchors_preset(LayoutPreset::FULL_RECT);
        base_ui.set_mouse_filter(MouseFilter::IGNORE);
        // SDK scene UI is creator-authored content, never explorer copy: the scene
        // decides what language it speaks. Set on the root so the whole per-scene UI
        // subtree inherits it and no Label/Button added later gets silently localized.
        base_ui.set_auto_translate_mode(AutoTranslateMode::DISABLED);
        base_ui.set_name("scenes_ui");
        let callable_on_ui_resize = self.base().callable("_on_ui_resize");
        base_ui.connect("resized", &callable_on_ui_resize);
        self.base_ui = base_ui;
        self.ui_canvas_information = self.create_ui_canvas_information();
    }

    /// Detach base_ui (and the scene UI roots parented under it) from the dying
    /// Explorer tree. Called by sign_out()/return_to_discover() right before
    /// change_scene_to_file so freeing the Explorer can't free UI nodes Rust
    /// still references (GODOT-EXPLORER-1DY); the orphan is freed by the next
    /// recreate_base_ui().
    #[func]
    fn detach_base_ui(&mut self) {
        if !self.base_ui.is_instance_valid() {
            return;
        }
        if let Some(mut parent) = self.base_ui.get_parent() {
            parent.remove_child(&self.base_ui.clone().upcast::<Node>());
        }
    }

    #[func]
    fn kill_scene(&mut self, scene_id: i32) -> bool {
        let scene_id = SceneId(scene_id);
        let now_us = (std::time::Instant::now() - self.begin_time).as_micros() as i64;
        if let Some(scene) = self.scenes.get_mut(&scene_id) {
            if let SceneState::Alive = scene.state {
                scene.state = SceneState::ToKill(now_us);
                self.dying_scene_ids.push(scene_id);
                return true;
            }
        }
        false
    }

    #[func]
    fn kill_all_scenes(&mut self) {
        let now_us = (std::time::Instant::now() - self.begin_time).as_micros() as i64;
        for (scene_id, scene) in self.scenes.iter_mut() {
            if let SceneState::Alive = scene.state {
                scene.state = SceneState::ToKill(now_us);
                self.dying_scene_ids.push(*scene_id);
            }
        }
    }

    // ============== Loading Session API ==============

    /// Start a new loading session for the given scene entity IDs.
    /// Any existing session is automatically cancelled.
    #[func]
    pub fn start_loading_session(&mut self, scene_entity_ids: PackedStringArray) {
        // Cancel any existing session
        if let Some(old_session) = self.current_loading_session.take() {
            tracing::debug!("[LOADING] Cancelling previous session {}", old_session.id);
            self.base_mut()
                .emit_signal("loading_cancelled", &[(old_session.id as i64).to_variant()]);
        }

        self.next_session_id += 1;
        let ids: Vec<String> = scene_entity_ids
            .as_slice()
            .iter()
            .map(|s| s.to_string())
            .collect();

        let count = ids.len() as i32;
        let session_id = self.next_session_id as i64;

        tracing::debug!(
            "[LOADING] START session {} with {} scenes: {:?}",
            session_id,
            count,
            ids
        );

        // Handle empty case - complete immediately
        if ids.is_empty() {
            tracing::debug!("[LOADING] Empty session, completing immediately");
            self.base_mut()
                .emit_signal("loading_complete", &[session_id.to_variant()]);
            return;
        }

        let session = LoadingSession::new(self.next_session_id, ids);
        self.current_loading_session = Some(session);

        self.base_mut().emit_signal(
            "loading_started",
            &[session_id.to_variant(), count.to_variant()],
        );
        // Loading funnel: begin an "auto" load if none is active yet (streaming into a parcel
        // with no loading-screen entry point), then record the initial metadata phase.
        if !self.loading_funnel.is_active() {
            let ctx = self.make_loading_begin_context("auto".to_string(), String::new());
            let ev = self.loading_funnel.begin(ctx, Instant::now());
            self.emit_loading_events(vec![ev]);
        }
        self.loading_funnel
            .on_phase(LoadingPhase::Metadata, Instant::now());
        self.base_mut().emit_signal(
            "loading_phase_changed",
            &[GString::from("metadata").to_variant()],
        );
    }

    /// Report that a scene entity's metadata was fetched
    #[func]
    pub fn report_scene_fetched(&mut self, scene_entity_id: GString) {
        if let Some(session) = &mut self.current_loading_session {
            session.report_scene_fetched(&scene_entity_id.to_string());
            self.check_loading_phase_transition();
            self.emit_loading_progress();
        }
    }

    /// Reset per-state CPU timing buckets used by the GP benchmark to measure
    /// where steady-state per-frame work goes (call right before sampling).
    #[func]
    pub fn reset_state_timing(&mut self) {
        super::update_scene::reset_state_timing();
    }

    /// Drain per-state CPU timing buckets as `State=us(count)\n...` lines.
    /// Call right after sampling; embed in benchmark JSON for analysis.
    #[func]
    pub fn drain_state_timing(&mut self) -> GString {
        let s = super::update_scene::drain_state_timing();
        GString::from(s.as_str())
    }

    /// Reset CRDT cross-boundary metrics (send/recv bytes, op counts, dirty
    /// entries). Call right before sampling.
    #[func]
    pub fn reset_crdt_metrics(&mut self) {
        crate::dcl::js::engine::reset_crdt_metrics();
    }

    /// Drain CRDT cross-boundary metrics as `key=value\n...` lines. Call right
    /// after sampling; embed in benchmark JSON.
    #[func]
    pub fn drain_crdt_metrics(&mut self) -> GString {
        let m = crate::dcl::js::engine::drain_crdt_metrics();
        let s = format!(
            "send_bytes={}\nsend_ops={}\nrecv_bytes={}\nrecv_ops={}\ndirty_lww_entries={}\ndirty_gos_entries={}\n",
            m.send_bytes, m.send_ops, m.recv_bytes, m.recv_ops, m.dirty_lww_entries, m.dirty_gos_entries,
        );
        GString::from(s.as_str())
    }

    /// Drain per-component-id breakdown of dirty entries from the Rust→V8 path.
    /// Returns a multi-line string: `lww:<name>(<id>)=<count>` then
    /// `gos:<name>(<id>)=<count>`, sorted descending. Bench runner embeds this
    /// in JSON to identify which SDK7 components dominate the round-trip.
    #[func]
    pub fn drain_crdt_component_breakdown(&mut self) -> GString {
        let breakdown = crate::dcl::js::engine::drain_crdt_component_breakdown();
        let mut out = String::new();
        for (id, count) in breakdown.lww {
            let name = crate::dcl::components::component_id_to_name(id);
            out.push_str(&format!("lww:{}({})={}\n", name, id, count));
        }
        for (id, count) in breakdown.gos {
            let name = crate::dcl::components::component_id_to_name(id);
            out.push_str(&format!("gos:{}({})={}\n", name, id, count));
        }
        GString::from(out.as_str())
    }

    /// Report that a scene was spawned and is now loading assets
    #[func]
    pub fn report_scene_spawned(&mut self, scene_id: i32, expected_assets: i32) {
        if let Some(session) = &mut self.current_loading_session {
            session.report_scene_spawned(SceneId(scene_id), expected_assets.max(0) as u32);
            self.check_loading_phase_transition();
            self.emit_loading_progress();
        }
    }

    /// Report that an asset started loading for a scene
    #[func]
    pub fn report_asset_loading_started(&mut self, scene_id: i32) {
        if let Some(session) = &mut self.current_loading_session {
            session.report_asset_loading_started(SceneId(scene_id));
            // Don't emit progress here - this increases the denominator
            // Progress will be emitted when assets complete
        }
    }

    /// Report that an asset finished loading for a scene
    #[func]
    pub fn report_asset_loaded(&mut self, scene_id: i32) {
        if let Some(session) = &mut self.current_loading_session {
            session.report_asset_loaded(SceneId(scene_id));
            self.check_loading_phase_transition();
            self.emit_loading_progress();
        }
    }

    /// Report that a scene is fully ready (tick >= 4 and all GLTF loaded)
    #[func]
    pub fn report_scene_ready(&mut self, scene_id: i32) {
        if let Some(session) = &mut self.current_loading_session {
            session.report_scene_ready(SceneId(scene_id));
            self.check_loading_phase_transition();
            self.emit_loading_progress();
        }
    }

    /// Report that a scene encountered an error (treat as ready to not block)
    #[func]
    pub fn report_scene_error(&mut self, scene_id: i32) {
        if let Some(session) = &mut self.current_loading_session {
            session.report_scene_error(SceneId(scene_id));
            self.check_loading_phase_transition();
            self.emit_loading_progress();
        }
    }

    /// Start floating islands generation phase with expected count
    #[func]
    pub fn start_floating_islands(&mut self, count: i32) {
        tracing::debug!("[LOADING] FLOATING ISLANDS START (count={})", count);
        if let Some(session) = &mut self.current_loading_session {
            tracing::debug!(
                "[LOADING] Session {} - floating islands starting, phase: {:?}, count: {}",
                session.id,
                session.phase,
                count
            );
            session.start_floating_islands(count as u32);
            self.check_loading_phase_transition();
            self.emit_loading_progress();
        } else {
            tracing::debug!("[LOADING] No active session for floating islands start");
        }
    }

    /// Report floating islands generation progress
    #[func]
    pub fn report_floating_islands_progress(&mut self, created: i32, total: i32) {
        if let Some(session) = &mut self.current_loading_session {
            session.report_floating_islands_progress(created as u32, total as u32);
            self.emit_loading_progress();
        }
    }

    /// Finish floating islands generation (100% progress)
    #[func]
    pub fn finish_floating_islands(&mut self) {
        tracing::debug!("[LOADING] FLOATING ISLANDS FINISH");
        if let Some(session) = &mut self.current_loading_session {
            tracing::debug!(
                "[LOADING] Session {} - floating islands finished, phase before: {:?}",
                session.id,
                session.phase
            );
            session.finish_floating_islands();
            self.check_loading_phase_transition();
            self.emit_loading_progress();
        } else {
            tracing::debug!("[LOADING] No active session for floating islands finish");
        }
    }

    /// Cancel the current loading session
    #[func]
    pub fn cancel_loading_session(&mut self) {
        if let Some(session) = self.current_loading_session.take() {
            self.base_mut()
                .emit_signal("loading_cancelled", &[(session.id as i64).to_variant()]);
        }
    }

    /// Check if there's an active loading session
    #[func]
    pub fn has_active_loading_session(&self) -> bool {
        self.current_loading_session.is_some()
    }

    /// Get the current loading progress (0-100)
    #[func]
    pub fn get_loading_progress(&mut self) -> f32 {
        if let Some(session) = &mut self.current_loading_session {
            session.calculate_progress()
        } else {
            100.0
        }
    }

    /// Get the current loading phase as a string
    #[func]
    pub fn get_loading_phase(&self) -> GString {
        if let Some(session) = &self.current_loading_session {
            GString::from(session.phase.as_str())
        } else {
            GString::from("idle")
        }
    }

    /// Internal: Check and emit phase transition
    fn check_loading_phase_transition(&mut self) {
        let (phase_changed, new_phase, is_complete, session_id) = {
            if let Some(session) = &mut self.current_loading_session {
                let changed = session.check_phase_transition();
                (
                    changed,
                    session.phase,
                    session.is_complete(),
                    session.id as i64,
                )
            } else {
                return;
            }
        };

        if phase_changed {
            tracing::debug!(
                "[LOADING] Phase changed to {:?} for session {}",
                new_phase,
                session_id
            );
            self.loading_funnel.on_phase(new_phase, Instant::now());
            self.base_mut().emit_signal(
                "loading_phase_changed",
                &[GString::from(new_phase.as_str()).to_variant()],
            );
        }

        if is_complete {
            tracing::debug!("[LOADING] COMPLETE - session {} finished", session_id);
            self.loading_funnel.on_complete(Instant::now());
            self.current_loading_session = None;
            self.base_mut()
                .emit_signal("loading_complete", &[session_id.to_variant()]);
        }
    }

    /// Internal: Emit loading progress
    fn emit_loading_progress(&mut self) {
        let Some(session) = &mut self.current_loading_session else {
            return;
        };
        let progress = session.calculate_progress();
        let (ready, total) = session.get_scene_counts();
        // Loading funnel: accumulate the 25-30% plateau band.
        self.loading_funnel.on_progress(progress, Instant::now());
        self.base_mut().emit_signal(
            "loading_progress",
            &[
                progress.to_variant(),
                (ready as i32).to_variant(),
                (total as i32).to_variant(),
            ],
        );
    }

    /// Internal: Check for individual scene timeouts (called from physics_process)
    fn check_loading_timeouts(&mut self) {
        let timed_out_scenes = {
            if let Some(session) = &mut self.current_loading_session {
                let now = Instant::now();
                let timed_out_scenes = session.get_timed_out_scenes(now);

                // Mark timed-out scenes as ready
                if !timed_out_scenes.is_empty() {
                    session.mark_timed_out_scenes_ready(timed_out_scenes.clone());
                }

                timed_out_scenes
            } else {
                return;
            }
        };

        // Log timed-out scenes
        if !timed_out_scenes.is_empty() {
            tracing::warn!(
                "Loading session: {} scenes timed out: {:?}",
                timed_out_scenes.len(),
                timed_out_scenes
            );
            self.check_loading_phase_transition();
            self.emit_loading_progress();
        }
    }

    /// Internal: Collect loading events from scenes and update loading session
    fn update_loading_session_from_scenes(&mut self) {
        if self.current_loading_session.is_none() {
            return;
        }

        // Get spawned scene IDs from the current session
        let spawned_in_session: HashSet<SceneId> = self
            .current_loading_session
            .as_ref()
            .map(|s| s.spawned_scenes.clone())
            .unwrap_or_default();

        // Collect all loading events from scenes
        let mut assets_started: Vec<(SceneId, u32)> = Vec::new();
        let mut assets_finished: Vec<(SceneId, u32)> = Vec::new();
        let mut scenes_ready: Vec<SceneId> = Vec::new();

        for (scene_id, scene) in self.scenes.iter_mut() {
            // Skip non-alive scenes
            if !matches!(scene.state, SceneState::Alive) {
                continue;
            }

            // Only track scenes that are part of this loading session
            if !spawned_in_session.contains(scene_id) {
                continue;
            }

            // Collect GLTF loading events
            if scene.gltf_loading_started_count > 0 {
                assets_started.push((*scene_id, scene.gltf_loading_started_count));
                scene.gltf_loading_started_count = 0;
            }
            if scene.gltf_loading_finished_count > 0 {
                assets_finished.push((*scene_id, scene.gltf_loading_finished_count));
                scene.gltf_loading_finished_count = 0;
            }

            // Check if scene is ready (tick >= 10 and no GLTF loading)
            // We wait for tick 10 instead of 4 to give GLTFs time to start loading
            if !scene.loading_reported_ready
                && scene.tick_number >= 10
                && scene.gltf_loading.is_empty()
            {
                tracing::debug!(
                    "[LOADING] Scene {:?} marked ready - tick={}, gltf_loading_count={}",
                    scene_id,
                    scene.tick_number,
                    scene.gltf_loading.len()
                );
                scene.loading_reported_ready = true;
                scenes_ready.push(*scene_id);
            }
        }

        // Now update the loading session with collected events
        let session = self.current_loading_session.as_mut().unwrap();

        for (scene_id, count) in assets_started {
            tracing::debug!(
                "[LOADING] Scene {:?} - {} assets STARTED loading",
                scene_id,
                count
            );
            for _ in 0..count {
                session.report_asset_loading_started(scene_id);
            }
        }

        for (scene_id, count) in assets_finished {
            tracing::debug!(
                "[LOADING] Scene {:?} - {} assets FINISHED loading (total: {}/{})",
                scene_id,
                count,
                session.loaded_assets.get(&scene_id).unwrap_or(&0) + count,
                session.expected_assets.get(&scene_id).unwrap_or(&0)
            );
            for _ in 0..count {
                session.report_asset_loaded(scene_id);
            }
        }

        let current_parcel = self.current_parcel_scene_id;
        let mut current_parcel_rendered = false;
        for scene_id in scenes_ready {
            tracing::debug!("[LOADING] Scene {:?} reported READY", scene_id);
            session.report_scene_ready(scene_id);
            if scene_id == current_parcel {
                current_parcel_rendered = true;
            }
        }

        // Loading funnel: the current parcel scene reaching ready is the "scene rendered" milestone.
        if current_parcel_rendered {
            self.loading_funnel.on_scene_rendered(Instant::now());
        }

        // Check for phase transitions and emit progress
        self.check_loading_phase_transition();
        self.emit_loading_progress();
    }

    // ---- Loading funnel (single Segment "Loading Event") -------------------------------------
    // Session-derived milestones are fed internally from the lifecycle above. A few marks
    // originate in GDScript UI/realm code (the loading-screen boundary, the /about fetch, scene
    // discovery, realm-resolution failure, GLTF group failures) and are pushed in through these
    // #[func]s. The Godot-boundary helpers below read counts / emit so LoadingFunnel stays pure.

    /// Begin a load (loading screen shown). Supersedes any already-open load first.
    #[func]
    pub fn loading_begin_episode(&mut self, when: GString, realm: GString) {
        if self.loading_funnel.is_active() {
            self.loading_end_episode(GString::from("superseded"));
        }
        let ctx = self.make_loading_begin_context(when.to_string(), realm.to_string());
        let ev = self.loading_funnel.begin(ctx, Instant::now());
        self.emit_loading_events(vec![ev]);
    }

    /// End the current load (loading screen hidden, or superseded).
    #[func]
    pub fn loading_end_episode(&mut self, reason: GString) {
        let (loaded, loading, _) = self.loading_content_counts();
        let frames = Self::loading_process_frames();
        // Only a fallback for a load that began with no realm at all — the funnel keeps what it
        // knew at begin otherwise. See `LoadingFunnel::end`.
        let realm = self.current_realm_string();
        let events = self.loading_funnel.end(
            &reason.to_string(),
            &realm,
            loaded,
            loading,
            frames,
            Instant::now(),
        );
        self.emit_loading_events(events);
    }

    /// GDScript (realm.gd): the /about fetch returned — realm resolution milestone.
    #[func]
    pub fn loading_mark_about_end(&mut self) {
        self.loading_funnel.mark_about_end(Instant::now());
    }

    /// GDScript (scene_fetcher.gd): the desired-scene set was produced — discovery milestone.
    #[func]
    pub fn loading_mark_discovery(&mut self) {
        self.loading_funnel.mark_discovery(Instant::now());
    }

    /// GDScript (realm.gd): realm resolution failed — emit a realm_change_failed event correlated
    /// to the current load and mark it so it ends as `error`.
    #[func]
    pub fn loading_realm_change_failed(&mut self, realm: GString, reason: GString) {
        let ev = self
            .loading_funnel
            .realm_change_failed(&realm.to_string(), &reason.to_string());
        self.emit_loading_events(vec![ev]);
    }

    /// GDScript (gltf_loading_coordinator.gd): a source group failed to fetch/load.
    #[func]
    pub fn loading_note_asset_failure(&mut self, count: i32) {
        self.loading_funnel.note_asset_failure(count.max(0) as i64);
    }

    fn make_loading_begin_context(&self, when: String, realm: String) -> LoadingBeginContext {
        let realm = if realm.is_empty() {
            self.current_realm_string()
        } else {
            realm
        };
        let os = godot::classes::Os::singleton();
        LoadingBeginContext {
            when,
            realm,
            cpu_count: os.get_processor_count(),
            platform: os.get_name().to_string(),
            process_frames: Self::loading_process_frames(),
        }
    }

    /// (loaded, loading, download_mbs) from the ContentProvider — 0s if the singleton is gone.
    fn loading_content_counts(&self) -> (i64, i64, f64) {
        let Some(global) = DclGlobal::try_singleton() else {
            return (0, 0, 0.0);
        };
        let content_provider = global.bind().content_provider.clone();
        let cp = content_provider.bind();
        (
            cp.count_loaded_resources() as i64,
            cp.count_loading_resources() as i64,
            cp.get_download_speed_mbs(),
        )
    }

    fn current_realm_string(&self) -> String {
        let Some(global) = DclGlobal::try_singleton() else {
            return String::new();
        };
        let mut realm = global.bind().realm.clone();
        realm
            .call("get_realm_string", &[])
            .try_to::<GString>()
            .map(|g| g.to_string())
            .unwrap_or_default()
    }

    fn loading_process_frames() -> i64 {
        godot::classes::Engine::singleton().get_process_frames() as i64
    }

    fn emit_loading_events(
        &self,
        events: Vec<crate::analytics::data_definition::SegmentEventLoading>,
    ) {
        if events.is_empty() {
            return;
        }
        let Some(global) = DclGlobal::try_singleton() else {
            return;
        };
        let mut metrics = global.bind().metrics.clone();
        let mut metrics = metrics.bind_mut();
        for ev in events {
            metrics.queue_loading_event(ev);
        }
        // Flush right after every loading event so `started` and each `progress` pulse ship
        // immediately: a load can be abandoned (quit / kill) before the periodic 10s flush would
        // fire, and the whole point of these events is to survive that.
        metrics.flush();
    }

    // ============== End Loading Session API ==============

    #[func]
    fn on_primary_player_trigger_emote(&mut self, emote_id: GString, looping: bool, mask: i64) {
        let emote_command = PbAvatarEmoteCommand {
            emote_urn: emote_id.to_string(),
            r#loop: looping,
            timestamp: 0,
            mask: crate::avatars::emote_mask::component_mask_from_internal(mask),
            state: Some(EmoteState::EsStarted as i32),
        };

        self.append_primary_player_emote_command(emote_command);
    }

    #[func]
    fn on_primary_player_emote_finished(
        &mut self,
        emote_id: GString,
        interrupted: bool,
        mask: i64,
    ) {
        let state = if interrupted {
            EmoteState::EsInterrupted
        } else {
            EmoteState::EsFinished
        };
        let emote_command = PbAvatarEmoteCommand {
            emote_urn: emote_id.to_string(),
            r#loop: false,
            timestamp: 0,
            mask: crate::avatars::emote_mask::component_mask_from_internal(mask),
            state: Some(state as i32),
        };

        self.append_primary_player_emote_command(emote_command);
    }

    // Terminal state for an emote played on a scene-owned AvatarShape entity (NPC).
    // Starts are authored by the scene itself, so only endings are appended here.
    #[func]
    fn on_avatar_shape_emote_finished(
        &mut self,
        scene_id: i32,
        entity_id: i32,
        emote_id: GString,
        interrupted: bool,
        mask: i64,
    ) {
        let state = if interrupted {
            EmoteState::EsInterrupted
        } else {
            EmoteState::EsFinished
        };
        let emote_command = PbAvatarEmoteCommand {
            emote_urn: emote_id.to_string(),
            r#loop: false,
            timestamp: 0,
            mask: crate::avatars::emote_mask::component_mask_from_internal(mask),
            state: Some(state as i32),
        };

        if let Some(scene) = self.scenes.get_mut(&SceneId(scene_id)) {
            scene
                .avatar_scene_updates
                .avatar_emote_command
                .entry(SceneEntityId::from_i32(entity_id))
                .or_insert(Vec::new())
                .push(emote_command);
        }
    }

    // Primary player: send to all the scenes
    fn append_primary_player_emote_command(&mut self, emote_command: PbAvatarEmoteCommand) {
        for (_, scene) in self.scenes.iter_mut() {
            let emote_vector = scene
                .avatar_scene_updates
                .avatar_emote_command
                .entry(SceneEntityId::PLAYER)
                .or_insert(Vec::new());

            emote_vector.push(emote_command.clone());
        }
    }

    #[func]
    fn set_player_node(
        &mut self,
        player_avatar_node: Gd<Node3D>,
        player_body_node: Gd<Node3D>,
        console: Callable,
    ) {
        self.player_avatar_node = Some(player_avatar_node);
        self.player_body_node = Some(player_body_node);
        self.console = console;
    }

    /// Validity-filtered: the Player is freed with the Explorer on teardown, so
    /// a read in that window returns null rather than a dangling handle.
    #[func]
    pub fn get_player_avatar_node(&self) -> Option<Gd<Node3D>> {
        self.player_avatar_node
            .as_ref()
            .filter(|node| node.is_instance_valid())
            .cloned()
    }

    #[func]
    fn set_player_avatar_node(&mut self, node: Option<Gd<Node3D>>) {
        // Wire the local player's emote reporting here rather than in GDScript, so
        // it sits next to the handlers below and mirrors how remote avatars are
        // connected in AvatarScene. Guarded because the setter runs again whenever
        // the Explorer scene is rebuilt.
        if let Some(avatar) = node.as_ref() {
            let mut avatar = avatar.clone();
            for (signal, method) in [
                ("emote_triggered", "on_primary_player_trigger_emote"),
                ("emote_finished", "on_primary_player_emote_finished"),
            ] {
                let callable = self.base().callable(method);
                if !avatar.is_connected(signal, &callable) {
                    avatar.connect(signal, &callable);
                }
            }
        }
        self.player_avatar_node = node;
    }

    /// Validity-filtered: the Player is freed with the Explorer on teardown, so
    /// a read in that window returns null rather than a dangling handle.
    #[func]
    pub fn get_player_body_node(&self) -> Option<Gd<Node3D>> {
        self.player_body_node
            .as_ref()
            .filter(|node| node.is_instance_valid())
            .cloned()
    }

    #[func]
    fn set_player_body_node(&mut self, node: Option<Gd<Node3D>>) {
        self.player_body_node = node;
    }

    #[func]
    fn get_scene_content_mapping(&self, scene_id: i32) -> Gd<DclContentMappingAndUrl> {
        if let Some(scene) = self.scenes.get(&SceneId(scene_id)) {
            DclContentMappingAndUrl::from_ref(scene.content_mapping.clone())
        } else {
            DclContentMappingAndUrl::empty()
        }
    }

    /// Republishes a single file->hash entry in a running scene's content mapping,
    /// so the next asset request for `src` resolves to the new hash. An empty
    /// `hash` drops the entry (the file was deleted).
    ///
    /// Preview hot-reload only: the sdk-commands server sends an `UpdateModel`
    /// when a .glb changes, and the affected GltfContainers re-resolve their hash
    /// through `get_scene_content_mapping` on reload.
    ///
    /// Only `Scene::content_mapping` is updated, not the `SceneEntityDefinition`
    /// it was built from — a full scene reload re-fetches the definition from the
    /// preview server anyway, so the two can't drift into a stale state.
    ///
    /// Returns false when the scene isn't loaded, so callers can fall back to a
    /// full scene reload.
    #[func]
    fn update_scene_content_entry(&mut self, scene_id: i32, src: GString, hash: GString) -> bool {
        let Some(scene) = self.scenes.get_mut(&SceneId(scene_id)) else {
            return false;
        };

        let hash = hash.to_string();
        let hash = (!hash.is_empty()).then_some(hash);
        scene.content_mapping = Arc::new(
            scene
                .content_mapping
                .with_entry(&src.to_string(), hash.as_deref()),
        );
        true
    }

    #[func]
    fn get_scene_title(&self, scene_id: i32) -> GString {
        if let Some(scene) = self.scenes.get(&SceneId(scene_id)) {
            return scene.scene_entity_definition.get_title().to_godot();
        }
        GString::default()
    }

    #[func]
    pub fn get_scene_entity_id(&self, scene_id: i32) -> GString {
        if let Some(scene) = self.scenes.get(&SceneId(scene_id)) {
            return scene.scene_entity_definition.id.clone().to_godot();
        }
        GString::default()
    }

    /// Resolve a scene-emote URN (`urn:decentraland:off-chain:scene-emote:{scene_id}-{glb_hash}-{loop}`)
    /// against the currently loaded scenes. The URN payload cannot be dash-split:
    /// preview ids/hashes look like `b64-<base64>` and contain `-` themselves. Matching
    /// the payload against each loaded scene's entity id (exact prefix) is unambiguous.
    /// This is the path for emotes that arrive *without* local context — broadcast from
    /// remote players over comms, or AvatarShape expression triggers — where the
    /// per-avatar content registry used by triggerSceneEmote was never populated.
    /// Returns `{scene_id, glb_hash, base_url, audio_hash, looping}` or `{}`.
    #[func]
    pub fn resolve_scene_emote_urn(&self, emote_urn: GString) -> VarDictionary {
        const URN_PREFIX: &str = "urn:decentraland:off-chain:scene-emote:";
        let urn = emote_urn.to_string();
        let Some(payload) = urn.strip_prefix(URN_PREFIX) else {
            return VarDictionary::new();
        };
        let (payload, looping) = if let Some(p) = payload.strip_suffix("-true") {
            (p, true)
        } else if let Some(p) = payload.strip_suffix("-false") {
            (p, false)
        } else {
            return VarDictionary::new();
        };

        for scene in self.scenes.values() {
            let scene_entity_id = scene.scene_entity_definition.id.as_str();
            let Some(glb_hash) = payload
                .strip_prefix(scene_entity_id)
                .and_then(|rest| rest.strip_prefix('-'))
            else {
                continue;
            };
            let audio_hash = scene
                .content_mapping
                .get_scene_emote_hash_by_glb_hash(glb_hash)
                .and_then(|hash| hash.audio_hash)
                .unwrap_or_default();

            let mut dict = VarDictionary::new();
            dict.set("scene_id", scene_entity_id);
            dict.set("glb_hash", glb_hash);
            dict.set("base_url", scene.content_mapping.base_url.as_str());
            dict.set("audio_hash", audio_hash);
            dict.set("looping", looping);
            return dict;
        }
        VarDictionary::new()
    }

    #[func]
    fn get_scene_is_paused(&self, scene_id: i32) -> bool {
        if let Some(scene) = self.scenes.get(&SceneId(scene_id)) {
            scene.paused
        } else {
            false
        }
    }

    #[func]
    fn set_scene_is_paused(&mut self, scene_id: i32, value: bool) {
        if let Some(scene) = self.scenes.get_mut(&SceneId(scene_id)) {
            scene.paused = value;
        }
    }

    #[func]
    pub fn get_scene_id_by_parcel_position(&self, parcel_position: Vector2i) -> i32 {
        for scene in self.scenes.values() {
            if let SceneType::Global(_) = scene.scene_type {
                continue;
            }

            if scene
                .scene_entity_definition
                .scene_meta_scene
                .scene
                .parcels
                .contains(&parcel_position)
            {
                return scene.scene_id.0;
            }
        }

        SceneId::INVALID.0
    }

    #[func]
    fn get_scene_base_parcel(&self, scene_id: i32) -> Vector2i {
        if let Some(scene) = self.scenes.get(&SceneId(scene_id)) {
            return scene.scene_entity_definition.scene_meta_scene.scene.base;
        }
        Vector2i::default()
    }

    /// Debug: list scene IDs currently loaded in the renderer. Used by the
    /// developer-only debug WebSocket endpoint.
    #[func]
    fn debug_get_loaded_scene_ids(&self) -> PackedInt32Array {
        let mut out = PackedInt32Array::new();
        for scene_id in self.scenes.keys() {
            out.push(scene_id.0);
        }
        out
    }

    /// Debug: poison a scene's CRDT mutex, the state a renderer panic inside
    /// update_scene leaves behind (GODOT-EXPLORER-15F). Lets the kill-on-poison
    /// path be exercised end to end via debug-hub `eval`. No-op in production.
    /// The panic it raises goes through the global panic hook, so each use on a
    /// staging/dev build also reports a crash event there.
    #[func]
    fn debug_poison_scene_crdt(&self, scene_id: i32) -> bool {
        if DclGlobal::is_production() {
            return false;
        }
        let Some(scene) = self.scenes.get(&SceneId(scene_id)) else {
            return false;
        };
        let crdt = scene.dcl_scene.scene_crdt.clone();
        let _ = std::thread::spawn(move || {
            let _guard = crdt.lock();
            panic!("E2E test: poisoning scene CRDT mutex");
        })
        .join();
        scene.dcl_scene.scene_crdt.is_poisoned()
    }

    /// Debug: scene id of the parcel the player is standing on.
    #[func]
    fn debug_current_parcel_scene_id(&self) -> i32 {
        self.current_parcel_scene_id.0
    }

    /// Debug: list every alive entity id in a scene's CRDT state.
    /// Returns an empty array if the scene is not loaded.
    #[func]
    fn debug_list_entities(&self, scene_id: i32) -> PackedInt32Array {
        let mut out = PackedInt32Array::new();
        let Some(scene) = self.scenes.get(&SceneId(scene_id)) else {
            return out;
        };
        let Ok(crdt) = scene.dcl_scene.scene_crdt.lock() else {
            return out;
        };
        for number in 0u32..=u16::MAX as u32 {
            let (version, live) = crdt.entities.get_entity_stat(number as u16);
            if *live {
                let entity = SceneEntityId::new(number as u16, *version);
                out.push(entity.as_i32());
            }
        }
        out
    }

    /// Debug: returns the Godot `InstanceId` (as i64) of the UI Control
    /// associated with `entity_id` in `scene_id`, or `-1` if the entity has
    /// no UI node attached or the scene is not loaded. GDScript can resolve
    /// the returned id via `instance_from_id(...)`. Used by the debug WS
    /// `ui_scene` / `ui_entity` commands to inspect the 2D render tree
    /// (which lives separately from the 3D `DclNodeEntity3d` tree the
    /// `scene` / `entity` cmds walk).
    #[func]
    fn debug_get_entity_ui_control_id(&self, scene_id: i32, entity_id: i32) -> i64 {
        let Some(scene) = self.scenes.get(&SceneId(scene_id)) else {
            return -1;
        };
        let entity = SceneEntityId::from_i32(entity_id);
        match scene.godot_dcl_scene.get_node_or_null_ui(&entity) {
            Some(ui_node) => ui_node.base_control.instance_id().to_i64(),
            None => -1,
        }
    }

    /// Debug: returns the Transform.parent of `entity_id` in `scene_id` as an
    /// i64 (i32 encoded SceneEntityId). Returns -1 if no Transform exists for
    /// that entity or the scene is not loaded.
    #[func]
    fn debug_get_entity_parent(&self, scene_id: i32, entity_id: i32) -> i64 {
        let Some(scene) = self.scenes.get(&SceneId(scene_id)) else {
            return -1;
        };
        let Ok(crdt) = scene.dcl_scene.scene_crdt.lock() else {
            return -1;
        };
        let Some(transform_def) =
            crdt.get_lww_component_definition(crate::dcl::components::SceneComponentId::TRANSFORM)
        else {
            return -1;
        };
        let entity = SceneEntityId::from_i32(entity_id);
        let mut buf = Vec::new();
        {
            let mut writer = crate::dcl::serialization::writer::DclWriter::new(&mut buf);
            if transform_def.to_binary(entity, &mut writer).is_err() {
                return -1;
            }
        }
        let json = match crate::dcl::components::proto_components::deserialize_component_to_json(
            1, &buf,
        ) {
            Some(v) => v,
            None => return -1,
        };
        json.get("parent").and_then(|v| v.as_i64()).unwrap_or(-1)
    }

    /// Debug: returns the names of CRDT components present on an entity,
    /// without deserializing payloads. Cheap enough to call across every
    /// entity for the WS server's component-name filter pass. GOS components
    /// are included if the entity has any entries in them.
    #[func]
    fn debug_get_entity_component_names(&self, scene_id: i32, entity_id: i32) -> PackedStringArray {
        let mut out = PackedStringArray::new();
        let Some(scene) = self.scenes.get(&SceneId(scene_id)) else {
            return out;
        };
        let Ok(crdt) = scene.dcl_scene.scene_crdt.lock() else {
            return out;
        };
        let entity = SceneEntityId::from_i32(entity_id);
        let component_ids: Vec<crate::dcl::components::SceneComponentId> =
            crdt.components.keys().copied().collect();

        for component_id in component_ids {
            let present = if let Some(lww_def) = crdt.get_lww_component_definition(component_id) {
                lww_def
                    .get_opaque(entity)
                    .map(|o| o.value.is_some())
                    .unwrap_or(false)
            } else if let Some(gos_def) = crdt.get_gos_component_definition(component_id) {
                // Trait has no `len(entity)` — probe index 0 cheaply.
                let mut probe = Vec::new();
                let mut writer = crate::dcl::serialization::writer::DclWriter::new(&mut probe);
                gos_def.to_binary(entity, 0, &mut writer).is_ok()
            } else {
                false
            };
            if present {
                let name = crate::dcl::components::component_id_to_name(component_id.0);
                let key = if name == "Unknown" {
                    format!("Unknown_{}", component_id.0)
                } else {
                    name.to_string()
                };
                out.push(&key);
            }
        }
        out
    }

    /// Debug: returns all CRDT components on an entity, with payloads
    /// deserialized to JSON. Shape:
    /// `{"lww": {"Transform": {...}, "TextShape": {...}, ...},
    ///   "gos": {"PointerEventsResult": [{...}, {...}], ...}}`
    /// Returns an empty string if the scene is not loaded.
    #[func]
    fn debug_get_entity_components_json(&self, scene_id: i32, entity_id: i32) -> GString {
        let Some(scene) = self.scenes.get(&SceneId(scene_id)) else {
            return GString::default();
        };
        let entity = SceneEntityId::from_i32(entity_id);

        // Collect raw binary payloads while holding the lock; drop the lock
        // before doing the JSON deserialization to keep the locked section
        // tight (scenes also touch this mutex during their tick).
        type LwwBlobs = Vec<(u32, Vec<u8>)>;
        type GosBlobs = Vec<(u32, Vec<Vec<u8>>)>;
        let (lww_blobs, gos_blobs): (LwwBlobs, GosBlobs) = {
            let Ok(crdt) = scene.dcl_scene.scene_crdt.lock() else {
                return GString::default();
            };
            let mut lww_blobs = Vec::new();
            let mut gos_blobs = Vec::new();
            let component_ids: Vec<crate::dcl::components::SceneComponentId> =
                crdt.components.keys().copied().collect();

            for component_id in component_ids {
                // Try LWW first.
                if let Some(lww_def) = crdt.get_lww_component_definition(component_id) {
                    if let Some(opaque) = lww_def.get_opaque(entity) {
                        if opaque.value.is_some() {
                            let mut buf = Vec::new();
                            let mut writer =
                                crate::dcl::serialization::writer::DclWriter::new(&mut buf);
                            if lww_def.to_binary(entity, &mut writer).is_ok() {
                                lww_blobs.push((component_id.0, buf));
                            }
                        }
                        continue;
                    }
                }
                // Then GOS. The Generic trait has no count method, so probe
                // increasing indices until to_binary errors out.
                if let Some(gos_def) = crdt.get_gos_component_definition(component_id) {
                    let mut entries: Vec<Vec<u8>> = Vec::new();
                    let mut i = 0usize;
                    loop {
                        let mut buf = Vec::new();
                        let mut writer =
                            crate::dcl::serialization::writer::DclWriter::new(&mut buf);
                        if gos_def.to_binary(entity, i, &mut writer).is_err() {
                            break;
                        }
                        entries.push(buf);
                        i += 1;
                        // Defensive cap; GOS values cap is 100 per entity.
                        if i > 256 {
                            break;
                        }
                    }
                    if !entries.is_empty() {
                        gos_blobs.push((component_id.0, entries));
                    }
                }
            }
            (lww_blobs, gos_blobs)
        };

        let mut lww_json = serde_json::Map::new();
        for (component_id, buf) in lww_blobs {
            let name = crate::dcl::components::component_id_to_name(component_id);
            let key = if name == "Unknown" {
                format!("Unknown_{}", component_id)
            } else {
                name.to_string()
            };
            match crate::dcl::components::proto_components::deserialize_component_to_json(
                component_id,
                &buf,
            ) {
                Some(v) => {
                    lww_json.insert(key, v);
                }
                None => {
                    lww_json.insert(
                        key,
                        serde_json::json!({ "__decode_error": true, "bytes_len": buf.len() }),
                    );
                }
            }
        }

        let mut gos_json = serde_json::Map::new();
        for (component_id, entries) in gos_blobs {
            let name = crate::dcl::components::component_id_to_name(component_id);
            let key = if name == "Unknown" {
                format!("Unknown_{}", component_id)
            } else {
                name.to_string()
            };
            let arr: Vec<serde_json::Value> = entries
                .into_iter()
                .map(|buf| {
                    crate::dcl::components::proto_components::deserialize_component_to_json(
                        component_id,
                        &buf,
                    )
                    .unwrap_or_else(
                        || serde_json::json!({ "__decode_error": true, "bytes_len": buf.len() }),
                    )
                })
                .collect();
            gos_json.insert(key, serde_json::Value::Array(arr));
        }

        let out = serde_json::json!({ "lww": lww_json, "gos": gos_json });
        GString::from(out.to_string().as_str())
    }

    fn compute_scene_distance(&mut self) {
        self.current_parcel_scene_id = SceneId::INVALID;

        let Some(player_avatar) = self.get_player_avatar_node() else {
            return;
        };
        let mut player_global_position = player_avatar.get_global_transform().origin;
        player_global_position.x *= 0.0625;
        player_global_position.y *= 0.0625;
        player_global_position.z *= -0.0625;
        let player_parcel_position = Vector2i::new(
            player_global_position.x.floor() as i32,
            player_global_position.z.floor() as i32,
        );

        for (id, scene) in self.scenes.iter_mut() {
            let (distance, inside_scene) = scene.min_distance(&player_parcel_position);
            scene.distance = distance;
            if inside_scene {
                if let SceneType::Parcel = scene.scene_type {
                    self.current_parcel_scene_id = *id;
                }
            }
        }
    }

    /// Renderer state captured once per frame at the kick.
    fn build_frame_context(&mut self, player_avatar: &Gd<Node3D>) -> FrameContext {
        let player_global_transform = player_avatar.get_global_transform();
        let camera_node = self.base().get_viewport().and_then(|x| x.get_camera_3d());

        let (camera_global_transform, camera_mode) = match camera_node.as_ref() {
            Some(camera_node) => {
                let camera_global_transform = camera_node.get_global_transform();
                let camera_node = camera_node.clone().try_cast::<DclCamera3D>();
                let camera_mode = if let Ok(camera_node) = camera_node {
                    camera_node.bind().get_camera_mode()
                } else {
                    0
                };
                (camera_global_transform, camera_mode)
            }

            None => (player_global_transform, 0),
        };

        // Compute PrimaryPointerInfo (SDK component 1209) once per frame. Written on the
        // scene RootEntity so scenes reading `worldRayDirection` (e.g. Genesis Plaza's
        // fishing raycast) get a valid vector instead of `undefined` (issue #2411). Uses the
        // same screen point selection as `get_current_mouse_entity`.
        let primary_pointer_info = camera_node.as_ref().map(|camera_node| {
            let screen_point = if self.raycast_use_cursor_position {
                self.cursor_position
            } else {
                self.crosshair_screen_point.unwrap_or(self.viewport_center)
            };
            let dir = camera_node.project_ray_normal(screen_point);
            let screen_delta = screen_point - self.last_cursor_position;
            self.last_cursor_position = screen_point;

            PbPrimaryPointerInfo {
                pointer_type: Some(PointerType::PotMouse as i32),
                screen_coordinates: Some(
                    crate::dcl::components::proto_components::common::Vector2 {
                        x: screen_point.x,
                        y: screen_point.y,
                    },
                ),
                screen_delta: Some(crate::dcl::components::proto_components::common::Vector2 {
                    x: screen_delta.x,
                    y: screen_delta.y,
                }),
                // Godot -> DCL world space flips Z (see raycast.rs / transform_and_parent.rs)
                world_ray_direction: Some(
                    crate::dcl::components::proto_components::common::Vector3 {
                        x: dir.x,
                        y: dir.y,
                        z: -dir.z,
                    },
                ),
            }
        });

        // EngineInfo.frame_number counts rendered/main-loop frames (Unity reports
        // Time.frameCount), which is also the cadence scenes are kicked at.
        let frames_count = godot::classes::Engine::singleton().get_process_frames();

        FrameContext {
            player_global_transform,
            camera_global_transform,
            camera_mode,
            primary_pointer_info,
            frames_count,
            movement: self.build_movement_frame(),
        }
    }

    /// Foreground = the scene the player stands in plus the global scenes. They
    /// are kicked every frame and waited on before the draw (frame_sync.rs).
    fn foreground_scene_ids(&self) -> Vec<SceneId> {
        let mut ids = Vec::with_capacity(1 + self.global_scene_ids.len());
        if self.scenes.contains_key(&self.current_parcel_scene_id) {
            ids.push(self.current_parcel_scene_id);
        }
        for id in self.global_scene_ids.iter() {
            if !ids.contains(id) && self.scenes.contains_key(id) {
                ids.push(*id);
            }
        }
        ids
    }

    /// Runs the scene's update state machine with this frame's renderer state.
    /// `apply_only` stops before the reply (see `_process_scene`).
    fn tick_scene(
        &mut self,
        scene_id: &SceneId,
        ctx: &FrameContext,
        end_time_us: i64,
        apply_only: bool,
        force_complete: bool,
    ) -> bool {
        // Resolved before borrowing the scene: the nametag state needs it, and binding
        // the SceneManager from inside its own update panics.
        let player_avatar_node = self.get_player_avatar_node();
        let Some(scene) = self.scenes.get_mut(scene_id) else {
            return false;
        };
        _process_scene(
            scene,
            end_time_us,
            ctx.frames_count,
            &ctx.camera_global_transform,
            &ctx.player_global_transform,
            ctx.camera_mode,
            &ctx.primary_pointer_info,
            self.console.clone(),
            &self.current_parcel_scene_id,
            &self.begin_time,
            &self.ui_canvas_information,
            &self.pool_manager,
            force_complete,
            apply_only,
            self.bench_disable_tweens,
            self.bench_disable_transforms,
            player_avatar_node.as_ref(),
            ctx.movement.as_ref(),
        )
    }

    /// True when the scene's thread ended without the kill handshake; the scene
    /// is then recorded as an abnormal exit and must be finalized by the caller.
    fn detect_thread_exit(&mut self, scene_id: &SceneId) -> bool {
        let Some(scene) = self.scenes.get(scene_id) else {
            return false;
        };
        if !scene.dcl_scene.thread_join_handle.is_finished() {
            return false;
        }
        // Breadcrumb only; the structured event is emitted from
        // finalize_scene_removal once the panic payload is known.
        tracing::warn!(
            "scene closed without kill signal: {} \"{}\" @ {:?}",
            scene.scene_entity_definition.id,
            scene.scene_entity_definition.get_title(),
            scene.scene_entity_definition.get_base_parcel()
        );
        if matches!(scene.scene_type, SceneType::Parcel) {
            self.crashed_scene_ids.push(*scene_id);
        }
        self.abnormal_exits
            .entry(*scene_id)
            .or_insert_with(|| EXIT_WITHOUT_KILL_SIGNAL.to_string());
        true
    }

    /// A renderer panic while holding this scene's CRDT lock leaves it poisoned:
    /// the scene could never be updated again, so treat it as a crash and kill it.
    fn kill_if_crdt_poisoned(&mut self, scene_id: &SceneId, current_time_us: i64) -> bool {
        let Some(scene) = self.scenes.get_mut(scene_id) else {
            return false;
        };
        if !scene.dcl_scene.scene_crdt.is_poisoned() {
            return false;
        }
        tracing::error!(
            "scene CRDT state poisoned, killing scene: {} \"{}\" @ {:?}",
            scene.scene_entity_definition.id,
            scene.scene_entity_definition.get_title(),
            scene.scene_entity_definition.get_base_parcel()
        );
        if matches!(scene.scene_type, SceneType::Parcel) {
            self.crashed_scene_ids.push(*scene_id);
        }
        let reason = match crate::tools::last_panic::take() {
            Some(panic) => crash_reason_summary(&format!("{CRDT_STATE_POISONED}: {panic}")),
            None => CRDT_STATE_POISONED.to_string(),
        };
        self.abnormal_exits.insert(*scene_id, reason);
        scene.state = SceneState::ToKill(current_time_us);
        self.dying_scene_ids.push(*scene_id);
        true
    }

    /// Applies every output the scene thread has sent, in order, within the
    /// foreground apply budget left for this frame. Returns true when nothing is
    /// left to apply (the scene is ready to reply, or in flight); false while an
    /// apply is still pending (GLTF load gate, CRDT locked, budget exhausted).
    ///
    /// Applying all queued outputs before replying is what keeps one reply per
    /// output: scenes that ship a `main.crdt` send two outputs before their first
    /// `onUpdate`, and answering each separately left the runner one reply ahead
    /// of the scene for its whole life.
    fn apply_foreground_outputs(&mut self, scene_id: &SceneId, ctx: &FrameContext) -> bool {
        loop {
            let (has_output, stuck_frames) = {
                let Some(scene) = self.scenes.get(scene_id) else {
                    return false;
                };
                (scene.has_unapplied_output(), scene.stuck_frames)
            };
            if !has_output {
                return true;
            }

            let remaining_us = FOREGROUND_APPLY_BUDGET_US - self.frame_apply_spent_us;
            let force_complete = stuck_frames >= FOREGROUND_STUCK_FRAMES_THRESHOLD;
            if remaining_us <= 0 && !force_complete {
                return false;
            }
            if force_complete {
                if let Some(scene) = self.scenes.get(scene_id) {
                    tracing::warn!(
                        "Scene {:?} stuck for {} frames at state {:?}, forcing completion",
                        scene.scene_entity_definition.get_title(),
                        scene.stuck_frames,
                        scene.current_dirty.update_state,
                    );
                }
            }

            let apply_start = Instant::now();
            let now_us = (apply_start - self.begin_time).as_micros() as i64;
            let done = self.tick_scene(
                scene_id,
                ctx,
                now_us + remaining_us.max(0),
                true,
                force_complete,
            );
            let spent_us = apply_start.elapsed().as_micros() as i64;
            self.frame_apply_spent_us += spent_us;

            let Some(scene) = self.scenes.get_mut(scene_id) else {
                return false;
            };
            scene.frame_sync.apply_us_accum = scene
                .frame_sync
                .apply_us_accum
                .saturating_add(spent_us.min(u32::MAX as i64) as u32);
            if !done {
                scene.stuck_frames += 1;
                return false;
            }
            let apply_us = std::mem::take(&mut scene.frame_sync.apply_us_accum);
            scene
                .tick_stats
                .on_apply_done(apply_us, apply_us as i64 > FOREGROUND_APPLY_BUDGET_US);
            scene.stuck_frames = 0;

            if scene.enqueued_dirty.is_empty() {
                return true;
            }
            // A newer output supersedes the one just applied; its logs and RPCs
            // already ran, so drop it and apply the next one before replying.
            scene.current_dirty = scene.enqueued_dirty.remove(0);
        }
    }

    /// Sends this frame's renderer state to the scene thread, which unblocks its
    /// next `onUpdate`. The output of that tick is awaited by the collect phase.
    fn reply_foreground_scene(&mut self, scene_id: &SceneId, ctx: &FrameContext) {
        let Some(scene) = self.scenes.get_mut(scene_id) else {
            return;
        };
        if !scene.is_ready_to_reply() {
            return;
        }
        if scene.dcl_scene.main_sender_to_thread.capacity() == 0 {
            scene.frame_sync.kick_blocked += 1;
            return;
        }
        // Triggers fired in this iteration's physics step ship in this reply.
        collect_trigger_area_events(scene);

        let now = Instant::now();
        let now_us = (now - self.begin_time).as_micros() as i64;
        let sent = self.tick_scene(
            scene_id,
            ctx,
            now_us + MAX_TIME_PER_SCENE_TICK_US,
            false,
            false,
        );

        let Some(scene) = self.scenes.get_mut(scene_id) else {
            return;
        };
        if !sent {
            scene.frame_sync.kick_blocked += 1;
            return;
        }
        // The first reply answers the SDK's crdtGetState during onStart; the
        // runtime may take hundreds of ms before its first onUpdate, so it is
        // never awaited (FrameSyncState::on_reply_sent).
        scene.frame_sync.kick_time = scene.frame_sync.awaiting_output.then_some(now);
        scene.last_tick_us = now_us;
        scene.stuck_frames = 0;
    }

    /// KICK for one foreground scene: apply what it sent, then reply.
    fn kick_foreground_scene(
        &mut self,
        scene_id: &SceneId,
        ctx: &FrameContext,
        scene_to_remove: &mut HashSet<SceneId>,
    ) {
        {
            let Some(scene) = self.scenes.get(scene_id) else {
                return;
            };
            if scene.state != SceneState::Alive {
                return;
            }
        }
        if self.kill_if_crdt_poisoned(
            scene_id,
            (Instant::now() - self.begin_time).as_micros() as i64,
        ) {
            return;
        }
        if self.scenes.get(scene_id).is_some_and(|scene| scene.paused) {
            return;
        }
        if self.detect_thread_exit(scene_id) {
            scene_to_remove.insert(*scene_id);
            return;
        }
        if !self.apply_foreground_outputs(scene_id, ctx) {
            return;
        }
        self.reply_foreground_scene(scene_id, ctx);
    }

    /// Background scenes: distance-throttled priority order under a shared time
    /// budget, applied and replied in one pass, never waited on.
    fn run_background_scheduler(
        &mut self,
        ctx: &FrameContext,
        start_time_us: i64,
        end_time_us: i64,
        exclude: &[SceneId],
        scene_to_remove: &mut HashSet<SceneId>,
    ) {
        // Drop scene ids removed in a previous tick — sorted list can lag the
        // scenes map and the unwrap() below would panic on a stale id.
        let scenes = &self.scenes;
        self.sorted_scene_ids.retain(|id| scenes.contains_key(id));

        // TODO: review to define a better behavior
        let current_parcel_scene_id = self.current_parcel_scene_id;
        let scenes = &mut self.scenes;
        self.sorted_scene_ids.sort_by_key(|&scene_id| {
            let scene = scenes.get_mut(&scene_id).unwrap();
            if !scene.current_dirty.waiting_process || scene.paused {
                scene.next_tick_us = start_time_us + 120000;
                // Set at the end of the queue: scenes without processing from scene-runtime, wait until something comes
            } else if scene_id == current_parcel_scene_id {
                scene.next_tick_us = 1; // hardcoded priority for current parcel
            } else {
                scene.next_tick_us =
                    scene.last_tick_us + (20000.0 * scene.distance).clamp(10000.0, 100000.0) as i64;

                // TODO: distance in meters or in parcels
            }
            scene.next_tick_us
        });

        for index in 0..self.sorted_scene_ids.len() {
            let scene_id = self.sorted_scene_ids[index];
            if exclude.contains(&scene_id) {
                continue;
            }

            let current_time_us = (Instant::now() - self.begin_time).as_micros() as i64;
            let (next_tick_us, alive, paused, stuck_frames) = {
                let Some(scene) = self.scenes.get(&scene_id) else {
                    continue;
                };
                (
                    scene.next_tick_us,
                    scene.state == SceneState::Alive,
                    scene.paused,
                    scene.stuck_frames,
                )
            };
            if next_tick_us > current_time_us {
                break;
            }
            if (end_time_us - current_time_us) < MIN_TIME_TO_PROCESS_SCENE_US {
                break;
            }
            if !alive {
                continue;
            }
            if self.kill_if_crdt_poisoned(&scene_id, current_time_us) {
                continue;
            }
            if paused {
                continue;
            }
            if self.detect_thread_exit(&scene_id) {
                scene_to_remove.insert(scene_id);
                continue;
            }

            // Detect stuck scenes: if the scene thread has been waiting for a response
            // for too many frames, force-process to completion to unblock it.
            // This matches bevy-explorer's behavior of always processing each scene
            // to completion once started.
            const STUCK_FRAMES_THRESHOLD: u32 = 10;
            let force_complete = stuck_frames >= STUCK_FRAMES_THRESHOLD;
            if force_complete {
                if let Some(scene) = self.scenes.get(&scene_id) {
                    tracing::warn!(
                        "Scene {:?} stuck for {} frames at state {:?}, forcing completion",
                        scene.scene_entity_definition.get_title(),
                        scene.stuck_frames,
                        scene.current_dirty.update_state,
                    );
                }
            }

            let done = self.tick_scene(&scene_id, ctx, end_time_us, false, force_complete);
            let Some(scene) = self.scenes.get_mut(&scene_id) else {
                continue;
            };
            if done {
                scene.last_tick_us = (Instant::now() - self.begin_time).as_micros() as i64;
                scene.stuck_frames = 0;
            } else if scene.current_dirty.waiting_process {
                scene.stuck_frames += 1;
            }
        }
    }

    /// A kicked scene the collect phase should still block for.
    fn is_awaitable(&self, scene_id: &SceneId) -> bool {
        let Some(scene) = self.scenes.get(scene_id) else {
            return false;
        };
        scene.state == SceneState::Alive
            && !scene.paused
            && scene.frame_sync.kick_time.is_some()
            && !scene.dcl_scene.thread_join_handle.is_finished()
    }

    /// One frame at the effective rate unless overridden: `Engine.max_fps` when
    /// capped, else the display refresh rate, else 60 Hz.
    fn effective_tick_budget_us(&self) -> u64 {
        if self.frame_sync_tick_budget_ms >= 0.0 {
            return (self.frame_sync_tick_budget_ms * 1000.0) as u64;
        }
        let max_fps = godot::classes::Engine::singleton().get_max_fps();
        let hz = if max_fps > 0 {
            max_fps as f64
        } else {
            let refresh =
                godot::classes::DisplayServer::singleton().screen_get_refresh_rate() as f64;
            if refresh > 0.0 {
                refresh
            } else {
                60.0
            }
        };
        (1_000_000.0 / hz) as u64
    }

    /// Latest instant the collect phase may block until without delaying the
    /// frame: the frame slot (one tick budget) counted from the frame's start,
    /// minus what still has to run after the collect. The kick runs after the
    /// physics step, so the physics time is taken off the slot too; the render
    /// cost of the previous frame stands in for this frame's. Godot reports the
    /// physics time as the max over the last second, which keeps the estimate on
    /// the safe side. A deadline already in the past means no wait at all: the
    /// frame is drawn and the scene's output is applied at the next kick (the
    /// Bevy explorer spends the same leftover slack and nothing more).
    fn collect_deadline(&self, kick_start: Instant, budget_us: u64) -> Instant {
        let physics_us = (godot::classes::Performance::singleton()
            .get_monitor(godot::classes::performance::Monitor::TIME_PHYSICS_PROCESS)
            * 1_000_000.0)
            .max(0.0) as u64;
        let render_us = (godot::classes::RenderingServer::singleton().get_frame_setup_time_cpu()
            * 1_000.0)
            .max(0.0) as u64;
        let reserve_us = physics_us + render_us + COLLECT_SAFETY_MARGIN_US;
        kick_start + Duration::from_micros(budget_us.saturating_sub(reserve_us))
    }

    /// COLLECT: last `_process` callback of the frame (SceneFrameSyncCollector).
    /// Waits, within the frame's leftover slack (`collect_deadline`), for the
    /// outputs of the kicked foreground scenes, applies them, and syncs the
    /// PLAYER/CAMERA reflector nodes against the final camera pose. A scene that
    /// misses the deadline does not delay the frame. Returns the movement to hand to the
    /// player node when a scene drives it.
    pub(crate) fn frame_sync_collect_phase(&mut self) -> Option<Gd<DclPlayerMovement>> {
        let collect_start = Instant::now();
        self.receive_from_thread();

        let foreground = self.frame_sync_stats.foreground.clone();
        let mut waited_us: u64 = 0;
        let mut missed: HashSet<SceneId> = HashSet::new();
        let mut movement = None;

        let kicked_frame = match (self.pause, self.frame_kick_start, self.frame_ctx.take()) {
            (false, Some(kick_start), Some(ctx)) => Some((kick_start, ctx)),
            _ => None,
        };
        if let Some((kick_start, ctx)) = kicked_frame {
            let budget_us = self.effective_tick_budget_us();
            if budget_us > 0 {
                let deadline = self.collect_deadline(kick_start, budget_us);
                loop {
                    let pending: Vec<SceneId> = foreground
                        .iter()
                        .copied()
                        .filter(|id| self.is_awaitable(id))
                        .collect();
                    if pending.is_empty() {
                        break;
                    }
                    let now = Instant::now();
                    if now >= deadline {
                        missed.extend(pending);
                        break;
                    }
                    // The channel is shared by every scene: keep dispatching whatever
                    // arrives until the awaited outputs are in or the deadline passes.
                    match self.main_receiver_from_thread.recv_timeout(deadline - now) {
                        Ok(response) => {
                            self.handle_scene_response(response);
                            self.receive_from_thread();
                        }
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                            missed.extend(pending);
                            break;
                        }
                        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                            panic!("render thread receiver exploded");
                        }
                    }
                }
                waited_us = collect_start.elapsed().as_micros() as u64;
            }

            // Apply what arrived so this frame draws it.
            for scene_id in foreground.iter() {
                self.apply_foreground_outputs(scene_id, &ctx);
            }
            movement = self.drive_player(&foreground);
        }

        for scene_id in missed.iter() {
            if let Some(scene) = self.scenes.get_mut(scene_id) {
                scene.frame_sync.consecutive_misses += 1;
            }
        }

        let stats = &mut self.frame_sync_stats;
        stats.frames += 1;
        stats.last_frame_wait_us = waited_us;
        stats.last_frame_missed = missed.len() as u32;
        if waited_us > 0 {
            stats.frames_with_wait += 1;
            stats.wait_total_us += waited_us;
            FRAME_SYNC_WAIT_US.fetch_add(waited_us, Ordering::Relaxed);
        }
        if !missed.is_empty() {
            stats.frames_missed += 1;
        }
        for scene_id in foreground.iter() {
            if let Some(scene) = self.scenes.get_mut(scene_id) {
                scene.tick_stats.on_frame(
                    waited_us.min(u32::MAX as u64) as u32,
                    missed.contains(scene_id),
                    false,
                );
            }
        }

        self.emit_tick_perf_warnings();
        self.log_frame_sync_health();
        self.sync_player_camera_reflectors();
        movement
    }

    /// One info line per ~minute of frames: rendered frames vs scene ticks,
    /// replies and misses per foreground scene. Cheap, and enough to tell from a
    /// plain log (or a Sentry breadcrumb trail) whether ticks and frames stayed
    /// 1:1 or a scene stopped answering.
    fn log_frame_sync_health(&self) {
        const EVERY_FRAMES: u64 = 3600;
        let stats = &self.frame_sync_stats;
        if stats.frames == 0 || !stats.frames.is_multiple_of(EVERY_FRAMES) {
            return;
        }
        let fps = godot::classes::Engine::singleton().get_frames_per_second();
        let scenes: Vec<String> = stats
            .foreground
            .iter()
            .filter_map(|id| self.scenes.get(id))
            .map(|scene| {
                format!(
                    "[{} \"{}\" ticks={} tick_number={} replies={} in_flight={} missed={} blocked={} last_js={}us rt_p95={}us]",
                    scene.scene_id.0,
                    scene.scene_entity_definition.get_title(),
                    scene.tick_stats.ticks_total,
                    scene.tick_number,
                    scene.frame_sync.replies_sent,
                    scene.frame_sync.kick_time.is_some(),
                    scene.tick_stats.missed_frames,
                    scene.frame_sync.kick_blocked,
                    scene.tick_stats.last().map(|s| s.js_tick_us).unwrap_or(0),
                    scene.tick_stats.percentile(|s| s.round_trip_us, 0.95),
                )
            })
            .collect();
        tracing::info!(
            "frame sync: frames={} fps={:.0} budget={}us wait_total={}ms frames_missed={} scenes={} fg={}",
            stats.frames,
            fps,
            self.effective_tick_budget_us(),
            stats.wait_total_us / 1000,
            stats.frames_missed,
            self.scenes.len(),
            scenes.join(" "),
        );
    }

    /// Creator-facing warning on the in-app console when a foreground scene's
    /// onUpdate is slower than the frame budget or keeps missing frames. Checked
    /// every PERF_WARNING_CHECK_FRAMES frames, at most one line per scene per
    /// PERF_WARNING_MIN_INTERVAL_SECS, preview sessions only.
    fn emit_tick_perf_warnings(&mut self) {
        if !(is_scene_log_enabled() && is_scene_perf_warnings_enabled()) {
            return;
        }
        let budget_us = self.effective_tick_budget_us();
        let budget_ms = budget_us as f32 / 1000.0;
        let foreground = self.frame_sync_stats.foreground.clone();
        let mut lines: Vec<(SceneId, String)> = Vec::new();
        for scene_id in foreground {
            let Some(scene) = self.scenes.get_mut(&scene_id) else {
                continue;
            };
            if scene.tick_stats.frames_since_check < PERF_WARNING_CHECK_FRAMES {
                continue;
            }
            scene.tick_stats.frames_since_check = 0;
            if scene.state != SceneState::Alive || scene.paused {
                continue;
            }
            let p95_us = scene.tick_stats.percentile(|s| s.js_tick_us, 0.95);
            let missed_pct = scene.tick_stats.missed_pct();
            let over_budget = p95_us as u64 > budget_us;
            if !(over_budget || missed_pct >= PERF_WARNING_MISSED_PCT) {
                continue;
            }
            let recently_warned = scene
                .tick_stats
                .last_warning_at
                .map(|t| t.elapsed().as_secs_f32() < PERF_WARNING_MIN_INTERVAL_SECS)
                .unwrap_or(false);
            if recently_warned {
                continue;
            }
            scene.tick_stats.last_warning_at = Some(Instant::now());
            let p95_ms = p95_us as f32 / 1000.0;
            let message = if over_budget {
                format!(
                    "onUpdate p95 {p95_ms:.1} ms exceeds the {budget_ms:.1} ms frame budget: {missed_pct:.0}% of frames rendered without a fresh scene update"
                )
            } else {
                format!(
                    "{missed_pct:.0}% of frames rendered without a fresh scene update (onUpdate p95 {p95_ms:.1} ms, budget {budget_ms:.1} ms)"
                )
            };
            lines.push((scene_id, message));
        }
        for (scene_id, message) in lines {
            tracing::info!("[scene {}] {}", scene_id.0, message);
            if !self.console.is_valid() {
                continue;
            }
            let arguments = varray![
                scene_id.0,
                SceneLogLevel::SceneError as i32,
                self.total_time_seconds_time,
                message.to_godot()
            ];
            self.console.callv(&arguments);
        }
    }

    // Sync scene-tree PLAYER/CAMERA Node3D transforms with the real player +
    // camera every render frame, after the camera scripts finalised the pose.
    // Camera-parented scene entities (held items, first-person viewmodels)
    // inherit their world transform from these nodes.
    fn sync_player_camera_reflectors(&mut self) {
        let Some(current_camera_node) = self.base().get_viewport().and_then(|x| x.get_camera_3d())
        else {
            return;
        };

        let Some(player_avatar) = self.get_player_avatar_node() else {
            return;
        };
        let player_transform = player_avatar.get_global_transform();
        let camera_transform = current_camera_node.get_global_transform();

        if let Some(scene) = self.scenes.get_mut(&self.current_parcel_scene_id) {
            if let Some(scene_player_entity_node) = scene
                .godot_dcl_scene
                .get_node_or_null_3d_mut(&SceneEntityId::PLAYER)
            {
                scene_player_entity_node.set_global_transform(player_transform);
            }

            if let Some(scene_camera_entity_node) = scene
                .godot_dcl_scene
                .get_node_or_null_3d_mut(&SceneEntityId::CAMERA)
            {
                scene_camera_entity_node.set_global_transform(camera_transform);
            }
        }

        for scene_id in self.get_global_scene_ids().clone() {
            if let Some(scene) = self.scenes.get_mut(&scene_id) {
                if let Some(scene_player_entity_node) = scene
                    .godot_dcl_scene
                    .get_node_or_null_3d_mut(&SceneEntityId::PLAYER)
                {
                    scene_player_entity_node.set_global_transform(player_transform);
                }

                if let Some(scene_camera_entity_node) = scene
                    .godot_dcl_scene
                    .get_node_or_null_3d_mut(&SceneEntityId::CAMERA)
                {
                    scene_camera_entity_node.set_global_transform(camera_transform);
                }
            }
        }
    }

    /// Consume the pressure level published by the background memory monitor
    /// (issue #2002) and free memory before the OS kills the app. Detection runs
    /// off-thread so it survives a main-thread freeze; this acts the instant the
    /// main loop gets a slice of CPU.
    ///
    /// Policy: evict the farthest disposable parcel first (silent — the player is
    /// not in it). When only the current parcel and globals remain and we are
    /// still CRITICAL, warn once via `low_memory_warning` and let the user decide
    /// ("Continue anyway" / "Back to Discover") rather than kill the scene they
    /// are standing in. A settle window after each kill avoids thrashing while
    /// freed memory is reclaimed.
    fn handle_memory_pressure(&mut self) {
        let level = crate::tools::memory_monitor::PRESSURE_LEVEL.load(Ordering::Relaxed);

        if level == 0 {
            // Pressure cleared: re-arm the warning and drop any settle countdown.
            self.memory_modal_active = false;
            self.memory_settle_frames = 0;
            return;
        }

        if self.memory_settle_frames > 0 {
            self.memory_settle_frames -= 1;
            return;
        }

        // Pick the farthest non-current, non-global, alive parcel scene.
        let current = self.current_parcel_scene_id;
        let mut farthest: Option<(SceneId, f32)> = None;
        for (id, scene) in self.scenes.iter() {
            if !matches!(scene.state, SceneState::Alive) {
                continue;
            }
            if *id == current || matches!(scene.scene_type, SceneType::Global(_)) {
                continue;
            }
            if farthest.is_none_or(|(_, best)| scene.distance > best) {
                farthest = Some((*id, scene.distance));
            }
        }

        let available = crate::tools::memory_monitor::AVAILABLE_MB.load(Ordering::Relaxed);

        if let Some((scene_id, distance)) = farthest {
            let title = self
                .scenes
                .get(&scene_id)
                .map(|s| s.scene_entity_definition.get_title())
                .unwrap_or_default();
            crate::tools::memory_monitor::emit_log(&format!(
                "[MemMonitor] level={} available={}MB -> evict far scene id={} dist={:.1} '{}'",
                level, available, scene_id.0, distance, title
            ));
            self.kill_scene(scene_id.0);
            self.memory_settle_frames = MEMORY_SETTLE_FRAMES;
            return;
        }

        // Nothing disposable left (only the current parcel + globals). Rather
        // than kill the scene the player is in, warn once under CRITICAL and let
        // the user decide. If they already chose to continue, stay silent.
        if level >= 2 && !self.memory_modal_active && !self.memory_warning_dismissed {
            let entity_id = self
                .scenes
                .get(&current)
                .filter(|s| matches!(s.state, SceneState::Alive))
                .map(|s| s.scene_entity_definition.id.clone());

            if let Some(entity_id) = entity_id {
                let footprint = crate::tools::memory_monitor::FOOTPRINT_MB.load(Ordering::Relaxed);
                crate::tools::memory_monitor::emit_log(&format!(
                    "[MemMonitor] CRITICAL available={}MB footprint={}MB -> warn user (scene id={})",
                    available, footprint, current.0
                ));
                self.memory_modal_active = true;
                self.base_mut().emit_signal(
                    "low_memory_warning",
                    &[
                        current.0.to_variant(),
                        entity_id.to_godot().to_variant(),
                        footprint.to_variant(),
                        available.to_variant(),
                    ],
                );
            }
        }
    }

    /// Kills every scene whose `onUpdate` has not returned for
    /// SCENE_NOT_RESPONDING_TIMEOUT_SECS of rendered time and reports it as a
    /// crash, so the current parcel shows the scene-crash modal. Same policy as
    /// the Bevy explorer (scene marked broken, isolate terminated) and the Unity
    /// explorer (V8 interrupted, scene marked as errored). Runs after this
    /// frame's outputs were received, and only while the runner is not paused:
    /// outputs are not drained while paused, so a paused runner would otherwise
    /// time out healthy scenes.
    fn kill_unresponsive_scenes(&mut self, delta_seconds: f32) {
        // Scene tests block the scene thread on purpose (snapshot op).
        if self.frame_sync_wait_forced_off {
            return;
        }
        let unresponsive: Vec<SceneId> = self
            .scenes
            .iter_mut()
            .filter(|(_, scene)| scene.state == SceneState::Alive)
            .filter_map(|(scene_id, scene)| {
                scene
                    .frame_sync
                    .advance_unresponsive(delta_seconds)
                    .then_some(*scene_id)
            })
            .collect();
        if unresponsive.is_empty() {
            return;
        }

        let now_us = (Instant::now() - self.begin_time).as_micros() as i64;
        for scene_id in unresponsive {
            let Some(scene) = self.scenes.get_mut(&scene_id) else {
                continue;
            };
            tracing::warn!(
                "scene not responding: {} \"{}\" @ {:?} did not answer for {:.0}s, killing it",
                scene.scene_entity_definition.id,
                scene.scene_entity_definition.get_title(),
                scene.scene_entity_definition.get_base_parcel(),
                scene.frame_sync.unresponsive_secs
            );
            if matches!(scene.scene_type, SceneType::Parcel) {
                self.crashed_scene_ids.push(scene_id);
            }
            self.abnormal_exits.insert(
                scene_id,
                format!(
                    "scene not responding: onUpdate did not return for {SCENE_NOT_RESPONDING_TIMEOUT_SECS:.0}s"
                ),
            );
            // The scene thread is stuck inside onUpdate and would never read a
            // graceful kill; terminate V8 and let reap_dying_scenes() finalize
            // the scene once its thread exits (or force it after its timeout).
            Self::force_terminate_scene_v8(&scene_id);
            scene.state = SceneState::KillSignal(now_us);
            self.dying_scene_ids.push(scene_id);
        }
    }

    /// Advance the kill state machine for every dying scene and free those that
    /// have finished. Runs every frame from the top of `scene_runner_update`,
    /// unconditionally — before the `pause` / avatar-validity early-returns — so
    /// scenes killed on sign-out or realm change are guaranteed to be torn down
    /// (V8/Deno threads joined, Godot nodes freed) even after the lobby pauses the
    /// runner. Without this, killed scenes would linger forever as ToKill.
    /// Force-terminate a scene's V8 isolate via its handle. Last resort when the
    /// graceful kill can't be delivered or the thread won't exit on its own. Takes
    /// no `&self` so it can be called from inside `reap_dying_scenes`'s loop while a
    /// scene is mutably borrowed. No-op when built without `use_deno`.
    fn force_terminate_scene_v8(scene_id: &SceneId) {
        #[cfg(feature = "use_deno")]
        {
            if let Ok(handles) = crate::dcl::js::VM_HANDLES.lock() {
                if let Some(handle) = handles.get(scene_id) {
                    handle.terminate_execution();
                    tracing::info!("V8 execution terminated for scene {:?}", scene_id);
                }
            }
        }
        #[cfg(not(feature = "use_deno"))]
        {
            let _ = scene_id;
        }
    }

    fn reap_dying_scenes(&mut self) {
        if self.dying_scene_ids.is_empty() {
            return;
        }

        // Force-terminate a scene this long after the kill was *requested* if it
        // still hasn't finished — whether or not we ever managed to deliver the
        // graceful kill signal. Measured against the kill-request time for
        // `ToKill` and the kill-signal time for `KillSignal`.
        const KILL_SCENE_TIMEOUT_US: i64 = 10 * 1_000_000;

        let current_time_us = (std::time::Instant::now() - self.begin_time).as_micros() as i64;
        let mut scene_to_remove: HashSet<SceneId> = HashSet::new();
        let mut stale_scene_ids: Vec<SceneId> = Vec::new();

        for scene_id in self.dying_scene_ids.iter() {
            let Some(scene) = self.scenes.get_mut(scene_id) else {
                // The scene was already removed from the map (e.g. its nodes were
                // freed with the Explorer during sign-out before we reaped it).
                // Drop the dangling id below instead of unwrap()-panicking on it.
                stale_scene_ids.push(*scene_id);
                continue;
            };
            match scene.state {
                SceneState::ToKill(request_time_us) => {
                    match scene
                        .dcl_scene
                        .main_sender_to_thread
                        .try_send(RendererResponse::Kill)
                    {
                        Ok(()) => {
                            scene.state = SceneState::KillSignal(current_time_us);
                        }
                        // Receiver already exited (e.g. scene thread panicked). The kill
                        // signal is moot; advance to KillSignal so the next tick's
                        // is_finished() check moves the state to Dead and the scene
                        // gets cleaned up. Without this, the loop body would re-fire
                        // try_send every physics tick and spam the logger at ~60 Hz.
                        Err(TrySendError::Closed(_)) => {
                            tracing::warn!(
                                "scene channel closed before kill signal; advancing to KillSignal scene_id={:?}",
                                scene_id
                            );
                            scene.state = SceneState::KillSignal(current_time_us);
                        }
                        // Capacity-1 channel and the scene thread hasn't drained the
                        // previous RendererResponse (its JS is wedged and never calls
                        // op_crdt_recv_wait). We can't deliver the graceful kill, so
                        // without a timeout here the scene would stay ToKill forever and
                        // its Godot nodes would never be freed — leaving the old scene
                        // rendered on top of the new one after a teleport (issue #2229).
                        // The V8 force-terminate below doesn't need the channel, so apply
                        // it once we're past the timeout measured from the kill *request*.
                        Err(TrySendError::Full(_)) => {
                            let elapsed_from_request_us = current_time_us - request_time_us;
                            if elapsed_from_request_us > KILL_SCENE_TIMEOUT_US {
                                tracing::error!(
                                    "timeout delivering kill to scene {:?} (channel full for {}s), forcing V8 termination",
                                    scene_id,
                                    elapsed_from_request_us / 1_000_000
                                );
                                Self::force_terminate_scene_v8(scene_id);
                                // Mark as dead - thread should exit soon after V8 termination
                                scene.state = SceneState::Dead;
                            }
                        }
                    }
                }
                SceneState::KillSignal(kill_time_us) => {
                    if scene.dcl_scene.thread_join_handle.is_finished() {
                        scene.state = SceneState::Dead;
                    } else {
                        let elapsed_from_kill_us = current_time_us - kill_time_us;
                        if elapsed_from_kill_us > KILL_SCENE_TIMEOUT_US {
                            // Timeout from the kill signal - force terminate V8
                            tracing::error!(
                                "timeout killing scene {:?}, forcing V8 termination",
                                scene_id
                            );
                            Self::force_terminate_scene_v8(scene_id);
                            // Mark as dead - thread should exit soon after V8 termination
                            scene.state = SceneState::Dead;
                        }
                    }
                }
                SceneState::Dead => {
                    scene_to_remove.insert(*scene_id);
                }
                _ => {
                    if scene.dcl_scene.thread_join_handle.is_finished() {
                        tracing::warn!(
                            "scene closed without kill signal: {} \"{}\" @ {:?}",
                            scene.scene_entity_definition.id,
                            scene.scene_entity_definition.get_title(),
                            scene.scene_entity_definition.get_base_parcel()
                        );
                        scene.state = SceneState::Dead;
                        self.abnormal_exits
                            .entry(*scene_id)
                            .or_insert_with(|| EXIT_WITHOUT_KILL_SIGNAL.to_string());
                    }
                }
            }
        }

        // Drop any dangling ids whose scenes are already gone, so we don't retry
        // (and re-panic) on them every frame.
        if !stale_scene_ids.is_empty() {
            self.sorted_scene_ids
                .retain(|x| !stale_scene_ids.contains(x));
            self.dying_scene_ids
                .retain(|x| !stale_scene_ids.contains(x));
            self.global_scene_ids
                .retain(|x| !stale_scene_ids.contains(x));
        }

        for scene_id in scene_to_remove.iter() {
            self.finalize_scene_removal(scene_id);
        }
    }

    /// Remove a single dead scene: free its Godot nodes, drop bookkeeping, join the
    /// thread and emit scene_killed / scene_crashed. Shared by the normal update
    /// path (scenes that exited while Alive) and reap_dying_scenes().
    fn finalize_scene_removal(&mut self, scene_id: &SceneId) {
        // Prune bookkeeping FIRST so that even if a later step (e.g. freeing an
        // already-freed Godot node) were to fail, the id can't get stuck in
        // dying_scene_ids and spam reap_dying_scenes() every frame.
        self.sorted_scene_ids.retain(|x| x != scene_id);
        self.dying_scene_ids.retain(|x| x != scene_id);
        self.global_scene_ids.retain(|x| x != scene_id);

        let Some(mut scene) = self.scenes.remove(scene_id) else {
            return;
        };
        let signal_data = (*scene_id, scene.scene_entity_definition.id.clone());

        let entity_id = &scene.scene_entity_definition.id;
        let reload_alive = self
            .scenes
            .values()
            .any(|other| &other.scene_entity_definition.id == entity_id);
        crate::avatars::scene_look::forget_removed_scene(*scene_id, entity_id, reload_alive);

        // Scene plates are local-only and the player avatar outlives the scene: without
        // this the last scene's plate stays on screen after it is gone.
        if scene.avatar_nametags.contains(&SceneEntityId::PLAYER) {
            if let Some(mut player_avatar) = self.get_player_avatar_node() {
                player_avatar.call("clear_scene_nametag", &[]);
            }
        }
        scene.avatar_nametags.clear();

        // Drop the scene's external-content bookkeeping so a reload restarts
        // its counters from zero.
        crate::content::external_content::clear_scene(&scene.scene_entity_definition.id);

        // Cleanup trigger areas and release RIDs back to pool
        scene
            .trigger_areas
            .cleanup(self.pool_manager.borrow_mut().physics_area());

        // Cleanup Rust references first (doesn't free nodes yet)
        scene.cleanup();

        // Free root nodes - queue_free handles both removal from tree and freeing
        // This is safer than manually calling remove_child + queue_free separately
        // because queue_free schedules everything atomically for end of frame
        scene.godot_dcl_scene.free_root_nodes();

        // Clean up VM_HANDLES entry
        #[cfg(feature = "use_deno")]
        {
            if let Ok(mut handles) = crate::dcl::js::VM_HANDLES.lock() {
                handles.remove(scene_id);
            }
        }

        // Built before the join below moves the thread handle out of `scene`
        // (a partial move that would forbid borrowing `scene` afterwards).
        let recorded_reason = self.abnormal_exits.remove(scene_id);
        let mut is_abnormal = recorded_reason.is_some();
        let mut crash_report = SceneCrashReport::from_scene(
            &scene,
            recorded_reason
                .as_deref()
                .unwrap_or(EXIT_WITHOUT_KILL_SIGNAL),
        );

        if scene.dcl_scene.thread_join_handle.is_finished() {
            if let Err(err) = scene.dcl_scene.thread_join_handle.join() {
                let payload = if let Some(panic_info) = err.downcast_ref::<&str>() {
                    panic_info.to_string()
                } else if let Some(panic_info) = err.downcast_ref::<String>() {
                    panic_info.clone()
                } else {
                    "unknown panic payload".to_string()
                };
                let reason = crash_reason_summary(&format!("thread panicked: {}", payload));
                tracing::warn!("scene {} {}", scene_id.0, reason);
                // A panic is the most precise reason there is; it wins over
                // whatever the bookkeeping recorded when the death was noticed.
                crash_report.reason = reason;
                is_abnormal = true;
            }
        }

        // A masked emote this scene started would otherwise outlive it: the scene can no
        // longer call stopEmote, and re-entry can't resume it either, so clear it for good.
        // Read the node out before base_mut() below borrows self.
        if let Some(mut avatar_node) = self.get_player_avatar_node() {
            avatar_node.call(
                "clear_emote_owned_by_scene",
                &[signal_data.0 .0.to_variant()],
            );
        }

        self.base_mut().emit_signal(
            "scene_killed",
            &[signal_data.0 .0.to_variant(), signal_data.1.to_variant()],
        );

        if self.crashed_scene_ids.contains(scene_id) {
            self.crashed_scene_ids.retain(|x| x != scene_id);
            self.base_mut().emit_signal(
                "scene_crashed",
                &[signal_data.0 .0.to_variant(), signal_data.1.to_variant()],
            );
        }

        if is_abnormal {
            self.emit_scene_crash_report(crash_report);
        }
    }

    fn emit_scene_crash_report(&mut self, report: SceneCrashReport) {
        self.base_mut().emit_signal(
            "scene_crash_report",
            &[
                report.scene_id.0.to_variant(),
                report.entity_id.to_variant(),
                report.title.to_variant(),
                report.base_parcel.to_variant(),
                report.reason.to_variant(),
                report.uptime_s.to_variant(),
            ],
        );
    }

    fn receive_from_thread(&mut self) {
        loop {
            match self.main_receiver_from_thread.try_recv() {
                Ok(response) => self.handle_scene_response(response),
                Err(std::sync::mpsc::TryRecvError::Empty) => return,
                Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                    panic!("render thread receiver exploded");
                }
            }
        }
    }

    fn handle_scene_response(&mut self, response: SceneResponse) {
        match response {
            SceneResponse::Error(scene_id, msg) => {
                let mut arguments = VarArray::new();
                arguments.push(&(scene_id.0).to_variant());
                arguments.push(&(SceneLogLevel::SystemError as i32).to_variant());
                arguments.push(&self.total_time_seconds_time.to_variant());
                arguments.push(&msg.to_godot().to_variant());
                self.console.callv(&arguments);
            }
            SceneResponse::Ok {
                scene_id,
                dirty_crdt_state,
                logs,
                rpc_calls,
                js_tick_us,
                deno_memory_stats,
            } => {
                if let Some(scene) = self.scenes.get_mut(&scene_id) {
                    // Update Deno memory stats if present
                    if deno_memory_stats.is_some() {
                        scene.deno_memory_stats = deno_memory_stats;
                    }

                    // Frame sync: this output answers the last kick.
                    let now = Instant::now();
                    let round_trip_us = scene
                        .frame_sync
                        .kick_time
                        .take()
                        .map(|kick| {
                            now.saturating_duration_since(kick)
                                .as_micros()
                                .min(u32::MAX as u128) as u32
                        })
                        .unwrap_or(0);
                    scene.frame_sync.on_output_received();
                    scene
                        .tick_stats
                        .on_output_received(js_tick_us, round_trip_us);

                    let dirty = Dirty {
                        waiting_process: true,
                        entities: dirty_crdt_state.entities,
                        lww_components: dirty_crdt_state.lww,
                        gos_components: dirty_crdt_state.gos,
                        logs,
                        renderer_response: None,
                        update_state: SceneUpdateState::None,
                        rpc_calls,
                    };

                    if !scene.current_dirty.waiting_process {
                        scene.current_dirty = dirty;
                    } else {
                        scene.enqueued_dirty.push(dirty);
                    }
                }
            }
            SceneResponse::RemoveGodotScene(scene_id, logs) => {
                if let Some(scene) = self.scenes.get_mut(&scene_id) {
                    scene.state = SceneState::Dead;
                    if !self.dying_scene_ids.contains(&scene_id) {
                        if matches!(scene.scene_type, SceneType::Parcel) {
                            self.crashed_scene_ids.push(scene_id);
                        }
                        // The runtime's last console line is the best
                        // description of why it bailed out.
                        let reason = logs
                            .last()
                            .map(|log| log.message.clone())
                            .unwrap_or_else(|| "scene runtime removed itself".to_string());
                        self.abnormal_exits.insert(scene_id, reason);
                        self.dying_scene_ids.push(scene_id);
                    }
                }
                // enable logs
                for log in &logs {
                    let mut arguments = VarArray::new();
                    arguments.push(&scene_id.0.to_variant());
                    arguments.push(&(log.level as i32).to_variant());
                    arguments.push(&(log.timestamp as f32).to_variant());
                    arguments.push(&log.message.to_godot().to_variant());
                    self.console.callv(&arguments);
                }
            }

            SceneResponse::TakeSnapshot {
                scene_id,
                src_stored_snapshot,
                camera_position,
                camera_target,
                screeshot_size,
                method,
                response,
            } => {
                let offset = if let Some(scene) = self.scenes.get(&scene_id) {
                    scene.scene_entity_definition.get_godot_3d_position()
                } else {
                    Vector3::new(0.0, 0.0, 0.0)
                };

                let global_camera_position =
                    Vector3::new(camera_position.x, camera_position.y, camera_position.z) + offset;

                let global_camera_target =
                    Vector3::new(camera_target.x, camera_target.y, camera_target.z) + offset;

                let mut testing_tools = DclGlobal::singleton().bind().get_testing_tools();
                if testing_tools.has_method("async_take_and_compare_snapshot") {
                    let mut dcl_rpc_sender: Gd<DclRpcSenderTakeAndCompareSnapshotResponse> =
                        DclRpcSenderTakeAndCompareSnapshotResponse::new_gd();
                    dcl_rpc_sender.bind_mut().set_sender(response);

                    testing_tools.call_deferred(
                        "async_take_and_compare_snapshot",
                        &[
                            scene_id.0.to_variant(),
                            src_stored_snapshot.to_variant(),
                            global_camera_position.to_variant(),
                            global_camera_target.to_variant(),
                            screeshot_size.to_variant(),
                            method
                                .to_godot_from_json()
                                .unwrap_or(VarDictionary::new().to_variant())
                                .to_variant(),
                            dcl_rpc_sender.to_variant(),
                        ],
                    );
                } else {
                    response.send(Err("Testing tools not available".to_string()));
                }
            }
        }
    }

    #[func]
    fn set_pause(&mut self, value: bool) {
        self.pause = value;
    }

    #[func]
    fn is_paused(&mut self) -> bool {
        self.pause
    }

    fn get_current_mouse_entity(&mut self) -> Option<RaycastResult> {
        const CL_POINTER: u32 = 1;
        const CL_AVATAR: u32 = 536870912; // Layer 30 for avatars

        let Some(camera_node) = self.base().get_viewport().and_then(|x| x.get_camera_3d()) else {
            self.pointer_ray = None;
            return None;
        };

        // Outside tap-cursor mode, aim where the crosshair is drawn (mobile sets
        // it per-frame); desktop keeps the viewport center. The ray ALWAYS starts
        // at the camera (issue #2709 review): RaycastHit fields are camera-relative
        // per raycast_hit.proto, so the centered avatar is dodged by excluding its
        // collider RIDs instead of pushing the origin forward.
        let screen_point = if self.raycast_use_cursor_position {
            self.cursor_position
        } else {
            self.crosshair_screen_point.unwrap_or(self.viewport_center)
        };

        let raycast_from = camera_node.project_ray_origin(screen_point);
        let raycast_dir = camera_node.project_ray_normal(screen_point);
        let raycast_to = raycast_from + raycast_dir * POINTER_RAY_LENGTH;
        self.pointer_ray = Some((raycast_from, raycast_dir));
        let mut space = camera_node.get_world_3d()?.get_direct_space_state()?;

        // Update the cached raycast query parameters
        self.cached_raycast_query.set_from(raycast_from);
        self.cached_raycast_query.set_to(raycast_to);
        self.cached_raycast_query
            .set_collision_mask(CL_POINTER | CL_AVATAR);
        // Need to collide with areas for avatars (they use Area3D)
        self.cached_raycast_query.set_collide_with_areas(true);
        // Never hit the local player's own body/wearables: the third-person avatar
        // is centered on screen (issue #2709), so the ray from the camera would
        // otherwise strike its back.
        let exclude = self.pointer_raycast_exclude.clone();
        self.cached_raycast_query.set_exclude(&exclude);

        let raycast_result = space.intersect_ray(&self.cached_raycast_query.clone());

        // Check if we hit anything at all
        if !raycast_result.contains_key("collider") {
            return None;
        }

        // Validate collider is still a valid object before calling methods on it
        // (object could be freed between raycast and method call during scene loading)
        let collider_obj: Gd<Object> = raycast_result.get("collider")?.try_to().ok()?;
        if !collider_obj.is_instance_valid() {
            return None;
        }

        // The raycast returns the closest hit, so we just need to identify what type it is
        // Priority is naturally handled by distance - closer objects are returned first

        // First check if this is a DCL entity (scene object)
        let has_dcl_entity_id = collider_obj.has_meta("dcl_entity_id");

        if has_dcl_entity_id {
            // It's a scene entity, return it
            let dcl_entity_id = collider_obj.get_meta("dcl_entity_id").to::<i32>();
            let dcl_scene_id = collider_obj.get_meta("dcl_scene_id").to::<i32>();

            let scene = self.scenes.get(&SceneId(dcl_scene_id))?;
            let scene_position = scene.godot_dcl_scene.root_node_3d.get_position();
            // Build the hit from the CAMERA ray origin (not the avatar position) so
            // `hit.length`/`global_origin`/`direction` are camera-relative, per
            // raycast_hit.proto. This is what makes `max_distance` a true camera-distance
            // gate (pointer_events.proto), independent of `max_player_distance` which is
            // measured from the avatar. Avatar position was an incidental earlier choice.
            let raycast_data = RaycastHit::from_godot_raycast(
                scene_position,
                raycast_from,
                &raycast_result,
                Some(dcl_entity_id as u32),
            )?;

            return Some(RaycastResult::SceneEntity(GodotDclRaycastResult {
                scene_id: SceneId(dcl_scene_id),
                entity_id: SceneEntityId::from_i32(dcl_entity_id),
                hit: raycast_data,
            }));
        }

        // If not a scene entity, check if it's an avatar
        let is_avatar =
            collider_obj.has_meta("is_avatar") && collider_obj.get_meta("is_avatar").booleanize();

        if is_avatar {
            // Check distance for avatar interactions (limit to 10 meters)
            const MAX_AVATAR_INTERACTION_DISTANCE: f32 = 10.0;

            // Get hit position from raycast result
            if let Some(position_variant) = raycast_result.get("position") {
                let hit_position = position_variant.to::<Vector3>();
                let distance = raycast_from.distance_to(hit_position);

                // Only allow avatar interaction within the distance limit
                if distance <= MAX_AVATAR_INTERACTION_DISTANCE {
                    // Walk up the node tree to find the DclAvatar node
                    // First try to cast collider_obj to Node for tree traversal
                    if let Ok(mut current_node) = collider_obj.clone().try_cast::<Node>() {
                        loop {
                            // Try to cast to DclAvatar
                            if let Ok(avatar) = current_node.clone().try_cast::<DclAvatar>() {
                                // Skip blocked avatars - they should not be interactable
                                if avatar.bind().blocked {
                                    return None;
                                }
                                return Some(RaycastResult::Avatar(avatar));
                            }

                            // Try to get parent
                            match current_node.get_parent() {
                                Some(parent) => current_node = parent,
                                None => break,
                            }
                        }
                    }
                }
            }
        }

        // Nothing found
        None
    }

    /// Most screens have no collider, so the physics ray passes through them: test the video
    /// screens' mesh bounds along the same ray, within VIDEO_FOCUS_MAX_DISTANCE and not behind
    /// the pointer collider it did hit. Scenes without video players are skipped, so the scan
    /// only runs where a screen exists.
    fn video_screen_along_pointer_ray(
        &self,
        physics_hit: &Option<GodotDclRaycastResult>,
    ) -> Option<(
        f32,
        SceneId,
        SceneEntityId,
        Gd<crate::godot_classes::dcl_video_player::DclVideoPlayer>,
    )> {
        let (ray_from, ray_dir) = self.pointer_ray?;
        let max_distance = physics_hit
            .as_ref()
            .map_or(VIDEO_FOCUS_MAX_DISTANCE, |hit| {
                hit.hit.length.min(VIDEO_FOCUS_MAX_DISTANCE)
            });
        let (distance, scene_id, entity_id, video_player) = self
            .scenes
            .iter()
            .filter_map(|(scene_id, scene)| {
                scene.video_screen_along_ray(ray_from, ray_dir).map(
                    |(distance, entity_id, video_player)| {
                        (distance, *scene_id, entity_id, video_player)
                    },
                )
            })
            .filter(|(distance, _, _, _)| *distance <= max_distance)
            .min_by(|a, b| a.0.total_cmp(&b.0))?;
        // Only the nearest candidate is tested: a screen hidden behind a wall in front of a
        // visible one would need a raycast per candidate, for a layout that does not occur.
        if self.is_pointer_ray_occluded(ray_from, ray_from + ray_dir * distance) {
            return None;
        }
        Some((distance, scene_id, entity_id, video_player))
    }

    /// Whether physics-only geometry (a wall whose collider is not on the pointer layer)
    /// stands between the camera and `to`. Only called once a screen is within reach, so
    /// this second raycast is rare.
    fn is_pointer_ray_occluded(&self, from: Vector3, to: Vector3) -> bool {
        const CL_POINTER_OR_PHYSICS: u32 = 3;
        // A screen's own collider sits on the surface the bounds test hit; ignore that.
        const SURFACE_TOLERANCE: f32 = 0.05;
        let Some(mut space) = self
            .base()
            .get_viewport()
            .and_then(|viewport| viewport.get_camera_3d())
            .and_then(|camera| camera.get_world_3d())
            .and_then(|mut world| world.get_direct_space_state())
        else {
            return false;
        };
        let Some(mut query) = PhysicsRayQueryParameters3D::create(from, to) else {
            return false;
        };
        query.set_collision_mask(CL_POINTER_OR_PHYSICS);
        query.set_exclude(&self.pointer_raycast_exclude);
        let result = space.intersect_ray(&query);
        let Some(position) = result.get("position") else {
            return false;
        };
        let hit_distance = position.to::<Vector3>().distance_to(from);
        hit_distance + SURFACE_TOLERANCE < to.distance_to(from)
    }

    #[signal]
    fn pointer_tooltip_changed();

    /// A short ia_pointer press→release on a video screen (issue #1381). The explorer's
    /// VideoFocusMode overlay opens on it with the screen's player.
    #[signal]
    fn open_video_focus_mode(
        video_player: Gd<crate::godot_classes::dcl_video_player::DclVideoPlayer>,
    );

    fn create_ui_canvas_information(&self) -> PbUiCanvasInformation {
        let canvas_size = self.base_ui.get_size();
        let window_size: Vector2i = godot::classes::DisplayServer::singleton().window_get_size();

        let device_pixel_ratio = window_size.y as f32 / canvas_size.y;

        // BorderRect carries indents (in canvas pixels) from each canvas edge to the
        // given rectangle. Clamp to [0, canvas] so a stale or oversized rect never
        // produces negative or out-of-canvas indents.
        let to_border = |rect: Rect2i| -> BorderRect {
            let pos = rect.position;
            let end = rect.end();
            BorderRect {
                top: (pos.y as f32).clamp(0.0, canvas_size.y),
                left: (pos.x as f32).clamp(0.0, canvas_size.x),
                right: (canvas_size.x - end.x as f32).clamp(0.0, canvas_size.x),
                bottom: (canvas_size.y - end.y as f32).clamp(0.0, canvas_size.y),
            }
        };

        PbUiCanvasInformation {
            device_pixel_ratio,
            width: canvas_size.x as i32,
            height: canvas_size.y as i32,
            // interactable = safe rect minus the chat column; screen_inset = safe rect only.
            interactable_area: Some(to_border(self.interactable_area)),
            screen_inset_area: Some(to_border(self.safe_area)),
        }
    }

    #[func]
    fn set_crosshair_screen_point(&mut self, screen_point: Vector2) {
        self.crosshair_screen_point = Some(screen_point);
    }

    #[func]
    fn clear_crosshair_screen_point(&mut self) {
        self.crosshair_screen_point = None;
    }

    #[func]
    fn set_pointer_raycast_exclude(&mut self, rids: Array<Rid>) {
        self.pointer_raycast_exclude = rids;
    }

    #[func]
    fn _on_ui_resize(&mut self) {
        self.ui_canvas_information = self.create_ui_canvas_information();

        // A resize invalidates the crosshair's screen point (it was computed for
        // the old size); drop it until GDScript pushes a fresh one.
        self.crosshair_screen_point = None;

        // Update cached viewport center when viewport resizes
        let viewport = self.base().get_viewport();
        if let Some(viewport) = viewport {
            let viewport_size = viewport.get_visible_rect();
            self.viewport_center =
                Vector2::new(viewport_size.size.x * 0.5, viewport_size.size.y * 0.5);
        }
    }

    #[func]
    fn set_interactable_area(&mut self, interactable_area: Rect2i) {
        self.interactable_area = interactable_area;
        self.ui_canvas_information = self.create_ui_canvas_information();
    }

    #[func]
    fn set_safe_area(&mut self, safe_area: Rect2i) {
        self.safe_area = safe_area;
        self.ui_canvas_information = self.create_ui_canvas_information();
    }

    #[func]
    pub fn get_current_parcel_scene_id(&self) -> i32 {
        self.current_parcel_scene_id.0
    }

    /// Simulates a scene crash for the current parcel scene.
    /// Used by the /scenecrash chat command for testing.
    #[func]
    pub fn debug_force_crash_current_scene(&mut self) {
        let scene_id = self.current_parcel_scene_id;
        if let Some(scene) = self.scenes.get(&scene_id) {
            let entity_id = scene.scene_entity_definition.id.clone();
            let report = SceneCrashReport::from_scene(scene, "debug: forced via /scenecrash");
            tracing::info!("Forcing crash signal for scene {:?}", scene_id);
            self.base_mut().emit_signal(
                "scene_crashed",
                &[scene_id.0.to_variant(), entity_id.to_variant()],
            );
            // Same report the real path emits, so /scenecrash exercises the
            // whole Sentry pipeline (seeder -> _before_send -> issue).
            self.emit_scene_crash_report(report);
        }
    }

    fn on_current_parcel_scene_changed(&mut self) {
        // base_ui can be dangling between Explorer teardown and recreate_base_ui()
        // (see comment on recreate_base_ui). Touching it would panic in
        // godot-rust's check_rtti — bail out, the next tick after the new
        // base_ui is attached will reconcile the scene tree.
        if !self.base_ui.is_instance_valid() {
            return;
        }
        // Reset input modifiers and skybox time when changing scenes
        // The new scene's components (if any) will be applied on the next update tick
        if let Some(mut global) = DclGlobal::try_singleton() {
            let mut global_bind = global.bind_mut();
            global_bind.reset_input_modifiers();
            global_bind.reset_touch_controls();
            let was_skybox_active = global_bind.sdk_skybox_time_active;
            global_bind.reset_skybox_time();
            let was_scene_skybox_active = global_bind.reset_skybox();
            drop(global_bind);
            if was_skybox_active {
                global.emit_signal("sdk_skybox_time_active_changed", &[false.to_variant()]);
            }
            if was_scene_skybox_active {
                // Deferred, and on DclGlobal (the signal's owner): a handler may resolve a
                // sky texture, which calls back into this SceneManager.
                let signal_args = [
                    "sdk_skybox_changed".to_variant(),
                    GString::new().to_variant(),
                    (-1i32).to_variant(),
                ];
                let mut global_node = global.clone();
                global_node.call_deferred("emit_signal", &signal_args);
            }
        }

        if let Some(scene) = self.scenes.get_mut(&self.last_current_parcel_scene_id) {
            for (_, audio_source_node) in scene.audio_sources.iter() {
                let mut audio_source_node = audio_source_node.clone();
                audio_source_node.bind_mut().set_dcl_enable(false);
                audio_source_node.call("apply_audio_props", &[false.to_variant()]);
            }
            for (_, audio_stream_node) in scene.audio_streams.iter_mut() {
                audio_stream_node.bind_mut().set_muted(true);
            }
            for (_, video_player_node) in scene.video_players.iter_mut() {
                video_player_node.bind_mut().set_muted(true);
            }

            // Stop and clear every particle system (idle scenes tick too slowly
            // for the per-frame reconcile to feel immediate).
            super::components::particle_system::reconcile_user_presence(scene, false);

            // Stop any wind/impulse the player just walked out of.
            scene.active_external_force = Vector3::ZERO;
            scene.pending_impulses.clear();

            scene
                .avatar_scene_updates
                .internal_player_data
                .insert(SceneEntityId::PLAYER, InternalPlayerData { inside: false });

            // leave it orphan! it will be re-added when you are in the scene, and deleted on scene deletion
            // Use call_deferred to avoid "Parent node is busy" errors during rapid scene transitions
            // The UI root dies with the old Explorer's base_ui subtree on
            // teardown — cloning it freed would panic (GODOT-EXPLORER-1DY).
            if scene.godot_dcl_scene.root_node_ui.is_instance_valid() {
                self.base_ui.call_deferred(
                    "remove_child",
                    &[scene.godot_dcl_scene.root_node_ui.clone().to_variant()],
                );
            }
        }

        if let Some(scene) = self.scenes.get_mut(&self.current_parcel_scene_id) {
            for (_, audio_source_node) in scene.audio_sources.iter() {
                let mut audio_source_node = audio_source_node.clone();
                audio_source_node.bind_mut().set_dcl_enable(true);
                audio_source_node.call("apply_audio_props", &[false.to_variant()]);
            }
            for (_, audio_stream_node) in scene.audio_streams.iter_mut() {
                audio_stream_node.bind_mut().set_muted(false);
            }
            for (_, video_player_node) in scene.video_players.iter_mut() {
                video_player_node.bind_mut().set_muted(false);
            }

            // Resume particle systems (restarts the ones in PLAYING state).
            super::components::particle_system::reconcile_user_presence(scene, true);

            scene
                .avatar_scene_updates
                .internal_player_data
                .insert(SceneEntityId::PLAYER, InternalPlayerData { inside: true });

            // Only a living scene with a live UI root gets re-attached: a ToKill
            // scene's UI is about to be freed, and a freed root (old Explorer's
            // base_ui subtree) would panic on clone (GODOT-EXPLORER-1DY).
            if matches!(scene.state, SceneState::Alive)
                && scene.godot_dcl_scene.root_node_ui.is_instance_valid()
            {
                self.base_ui
                    .add_child(&scene.godot_dcl_scene.root_node_ui.clone().upcast::<Node>());
            }
        }

        self.last_current_parcel_scene_id = self.current_parcel_scene_id;
        let mut avatars = DclGlobal::singleton().bind().avatars.clone();
        avatars
            .bind_mut()
            .set_current_scene_for_looks(self.current_parcel_scene_id);

        let scene_id = Variant::from(self.current_parcel_scene_id.0);
        self.base_mut()
            .emit_signal("on_change_scene_id", &[scene_id]);
    }

    #[signal]
    fn on_change_scene_id(scene_id: i32);

    #[signal]
    fn locomotion_settings_changed(settings: Gd<DclLocomotionSettings>);

    /// A scene moved the player this frame (`movement.driven`), or just stopped doing it.
    #[signal]
    fn player_moved_by_scene(movement: Gd<DclPlayerMovement>);

    /// Lets scenes drive the player with `AvatarMovement` and read `AvatarMovementInfo`.
    #[func]
    fn set_avatar_movement_enabled(&mut self, enabled: bool) {
        self.player_movement.enabled = enabled;
    }

    #[func]
    fn is_avatar_movement_enabled(&self) -> bool {
        self.player_movement.enabled
    }

    pub fn get_all_scenes_mut(&mut self) -> &mut HashMap<SceneId, Scene> {
        &mut self.scenes
    }

    pub fn get_all_scenes(&mut self) -> &HashMap<SceneId, Scene> {
        &self.scenes
    }

    pub fn get_scene_mut(&mut self, scene_id: &SceneId) -> Option<&mut Scene> {
        self.scenes.get_mut(scene_id)
    }

    pub fn get_scene(&self, scene_id: &SceneId) -> Option<&Scene> {
        self.scenes.get(scene_id)
    }

    pub fn get_global_scene_ids(&self) -> &Vec<SceneId> {
        &self.global_scene_ids
    }

    #[func]
    pub fn get_scene_entity_node_or_null_3d(
        &self,
        scene_id: i32,
        entity_id: u32,
    ) -> Option<Gd<Node3D>> {
        self.scenes.get(&SceneId(scene_id)).and_then(|x| {
            x.godot_dcl_scene
                .get_node_or_null_3d(&SceneEntityId::from_i32(entity_id as i32))
                .cloned()
        })
    }

    #[func]
    pub fn get_scene_virtual_camera(&self, scene_id: i32) -> Option<Gd<DclVirtualCamera>> {
        self.scenes
            .get(&SceneId(scene_id))
            .map(|x| x.virtual_camera.clone())
    }

    #[func]
    pub fn get_scene_locomotion_settings(
        &self,
        scene_id: i32,
    ) -> Option<Gd<DclLocomotionSettings>> {
        self.scenes
            .get(&SceneId(scene_id))
            .map(|x| x.locomotion_settings.clone())
    }

    #[func]
    pub fn get_current_scene_locomotion_settings(&self) -> Gd<DclLocomotionSettings> {
        self.scenes
            .get(&self.current_parcel_scene_id)
            .map(|x| x.locomotion_settings.clone())
            .unwrap_or_default()
    }

    /// Current parcel scene's external force on the player (Godot axes), or
    /// zero if no scene is driving one.
    #[func]
    pub fn get_active_external_force(&self) -> Vector3 {
        self.scenes
            .get(&self.current_parcel_scene_id)
            .map(|x| x.active_external_force)
            .unwrap_or(Vector3::ZERO)
    }

    /// Drain pending impulse vectors (Godot axes) from the current parcel
    /// scene. The player controller calls this once per physics tick.
    #[func]
    pub fn consume_pending_impulses(&mut self) -> PackedVector3Array {
        let Some(scene) = self.scenes.get_mut(&self.current_parcel_scene_id) else {
            return PackedVector3Array::new();
        };
        let drained: Vec<Vector3> = scene.pending_impulses.drain(..).collect();
        PackedVector3Array::from(drained.as_slice())
    }

    #[func]
    pub fn is_scene_tests_finished(&self, scene_id: i32) -> bool {
        let Some(scene) = self.scenes.get(&SceneId(scene_id)) else {
            return false;
        };

        scene.scene_test_plan_received
            && scene
                .scene_tests
                .iter()
                .all(|(_, test_result)| test_result.is_some())
    }

    #[func]
    pub fn get_scene_tests_result(&self, scene_id: i32) -> VarDictionary {
        let Some(scene) = self.scenes.get(&SceneId(scene_id)) else {
            return VarDictionary::default();
        };

        let test_total = scene.scene_tests.len() as u32;
        let mut test_fail = 0;
        let mut text_test_list = String::new();
        let mut text_detail_failed = String::new();
        for value in scene.scene_tests.iter() {
            if let Some(result) = value.1 {
                if result.ok {
                    text_test_list += &format!(
                        "\t🟢 {} (frames={},time={}): OK\n",
                        value.0, result.total_frames, result.total_time
                    );
                } else {
                    text_test_list += &format!(
                        "\t🔴 {} (frames={},time={}):",
                        value.0, result.total_frames, result.total_time
                    );
                    test_fail += 1;
                    if let Some(error) = &result.error {
                        text_test_list += "\tFAIL with Error\n";
                        text_detail_failed += &format!("🔴{}: ❌{}\n", value.0, error);
                    } else {
                        text_test_list += "\tFAIL with Unknown Error \n";
                    }
                }
            }
        }

        let mut text = format!(
            "Scene {:?} tests:\n",
            scene.scene_entity_definition.get_title()
        );
        text += &format!("{}\n", text_test_list);
        if test_fail == 0 {
            text += &format!(
                "✅ All tests ({}) passed in the scene {:?}\n",
                test_total,
                scene.scene_entity_definition.get_title()
            );
        } else {
            text += &format!(
                "❌ {} tests failed of {} in the scene {:?}\n",
                test_fail,
                test_total,
                scene.scene_entity_definition.get_title()
            );
        }

        let mut dict = VarDictionary::default();
        dict.set("text", text.to_variant());
        dict.set("text_detail_failed", text_detail_failed.to_variant());
        dict.set("total", test_total.to_variant());
        dict.set("fail", test_fail.to_variant());

        dict
    }

    /// Get total Deno/V8 memory usage across all scenes in MB
    #[func]
    pub fn get_total_deno_memory_mb(&self) -> f64 {
        self.scenes
            .values()
            .filter_map(|scene| scene.deno_memory_stats)
            .map(|stats| stats.used_heap_mb())
            .sum()
    }

    /// Get total Deno/V8 heap size across all scenes in MB
    #[func]
    pub fn get_total_deno_heap_size_mb(&self) -> f64 {
        self.scenes
            .values()
            .filter_map(|scene| scene.deno_memory_stats)
            .map(|stats| stats.total_heap_mb())
            .sum()
    }

    /// Get count of active Deno runtimes (scenes with memory stats)
    #[func]
    pub fn get_deno_scene_count(&self) -> i32 {
        self.scenes
            .values()
            .filter(|scene| scene.deno_memory_stats.is_some())
            .count() as i32
    }

    /// Get average Deno memory usage per scene in MB
    #[func]
    pub fn get_average_deno_memory_mb(&self) -> f64 {
        let count = self.get_deno_scene_count();
        if count > 0 {
            self.get_total_deno_memory_mb() / count as f64
        } else {
            0.0
        }
    }

    /// Get total Deno/V8 external memory across all scenes in MB
    /// External memory includes: typed arrays, ArrayBuffers, native bindings
    /// This is NOT included in used_heap_mb() and could be a significant leak source
    #[func]
    pub fn get_total_deno_external_memory_mb(&self) -> f64 {
        self.scenes
            .values()
            .filter_map(|scene| scene.deno_memory_stats)
            .map(|stats| stats.external_memory_mb())
            .sum()
    }

    /// Get total V8 heap limit across all scenes in MB
    #[func]
    pub fn get_total_deno_heap_limit_mb(&self) -> f64 {
        self.scenes
            .values()
            .filter_map(|scene| scene.deno_memory_stats)
            .map(|stats| stats.heap_limit_mb())
            .sum()
    }

    /// Get count of alive scenes (with active threads)
    #[func]
    pub fn get_alive_scene_count(&self) -> i32 {
        self.scenes
            .values()
            .filter(|scene| scene.state == SceneState::Alive)
            .count() as i32
    }

    /// Enable/disable full-resolution memory logging (issue #2002). Used by the
    /// "Continue anyway" path on the low-memory warning to capture the run-up to
    /// a possible crash at every sample instead of ~every 2s.
    #[func]
    fn set_memory_verbose_logging(&self, on: bool) {
        crate::tools::memory_monitor::set_verbose(on);
    }

    /// The user chose "Continue anyway" on the low-memory warning (issue #2002):
    /// stop warning for the rest of the session and keep the scene running.
    #[func]
    fn dismiss_memory_warning(&mut self) {
        self.memory_warning_dismissed = true;
    }

    /// Real process memory usage (resident set) in MB, or -1 when unavailable.
    /// Cross-platform. Exposed for the preview scene-stats overlay:
    /// `Performance.MEMORY_STATIC` only counts Godot's own allocator and is
    /// compiled out of release / mobile export templates (returns 0 there), so
    /// the overlay reads the real OS-level figure through here.
    #[func]
    fn get_process_memory_mb(&self) -> i32 {
        crate::tools::memory_monitor::used_memory_mb()
    }

    /// Headroom before the OS kills the process, in MB, as computed by the
    /// background memory monitor. -1 on desktop (monitor not running) and
    /// before its first sample. Read by SentrySeeder for the `memory` context.
    #[func]
    fn get_available_memory_mb(&self) -> i32 {
        crate::tools::memory_monitor::available_memory_mb()
    }

    /// Current pressure level: 0 ok, 1 warning, 2 critical (memory_monitor
    /// LEVEL_*). 0 wherever the monitor does not run.
    #[func]
    fn get_memory_pressure_level(&self) -> i32 {
        crate::tools::memory_monitor::PRESSURE_LEVEL.load(std::sync::atomic::Ordering::Relaxed)
            as i32
    }

    /// External (non-deployed) content the scene pulled at runtime, for the
    /// preview scene-stats overlay. Returns:
    ///   { "files": PackedStringArray of user://content cache filenames
    ///              (url-sourced textures; sizes are read from disk by the
    ///              caller), "fetch_bytes": bytes consumed via the scene's JS
    ///              fetch() (never stored on disk) }
    /// Empty dictionary when the scene id is unknown. Passive read — no I/O.
    #[func]
    fn get_scene_external_content(&self, scene_id: i32) -> VarDictionary {
        let mut dict = VarDictionary::new();
        let Some(scene) = self.scenes.get(&SceneId(scene_id)) else {
            return dict;
        };
        let (files, fetch_bytes) =
            crate::content::external_content::snapshot(&scene.scene_entity_definition.id);
        dict.set(
            "files",
            PackedStringArray::from_iter(files.iter().map(GString::from)),
        );
        dict.set("fetch_bytes", fetch_bytes as i64);
        dict
    }

    /// Milliseconds the collect phase may block for the foreground scenes' tick,
    /// measured from the kick. -1 = one frame at the effective fps (default),
    /// 0 = never wait. Ignored in scene-test mode, which never waits.
    #[func]
    fn set_frame_sync_tick_budget_ms(&mut self, value: f32) {
        if self.frame_sync_wait_forced_off {
            tracing::info!(
                "frame sync: tick budget {value} ms ignored, scene tests run without the wait"
            );
            return;
        }
        self.frame_sync_tick_budget_ms = if value < 0.0 { -1.0 } else { value.min(1000.0) };
        tracing::info!(
            "frame sync: tick budget set to {} ms (-1 = one frame at the fps cap)",
            self.frame_sync_tick_budget_ms
        );
    }

    /// Tick timing of one scene (frame_sync.rs / tick_stats.rs) for the preview
    /// stats panel, the debug hub and the benchmark. Times in ms, counters as
    /// ints, `missed_pct` over the last 120 rendered frames. Empty when unknown.
    #[func]
    fn get_scene_tick_stats(&self, scene_id: i32) -> VarDictionary {
        let mut dict = VarDictionary::new();
        let Some(scene) = self.scenes.get(&SceneId(scene_id)) else {
            return dict;
        };
        let stats = &scene.tick_stats;
        let ms = |us: u32| us as f64 / 1000.0;
        dict.set(
            "tick_budget_ms",
            self.effective_tick_budget_us() as f64 / 1000.0,
        );
        dict.set("ticks", stats.ticks_total as i64);
        dict.set("missed_frames", stats.missed_frames as i64);
        dict.set("skipped_ticks", stats.skipped_ticks as i64);
        dict.set("apply_overruns", stats.apply_overruns as i64);
        dict.set("window_ticks", stats.window_ticks() as i64);
        dict.set("window_frames", stats.window_frames() as i64);
        dict.set(
            "js_tick_last_ms",
            ms(stats.last().map(|s| s.js_tick_us).unwrap_or(0)),
        );
        dict.set(
            "js_tick_p50_ms",
            ms(stats.percentile(|s| s.js_tick_us, 0.5)),
        );
        dict.set(
            "js_tick_p95_ms",
            ms(stats.percentile(|s| s.js_tick_us, 0.95)),
        );
        dict.set(
            "round_trip_p50_ms",
            ms(stats.percentile(|s| s.round_trip_us, 0.5)),
        );
        dict.set(
            "round_trip_p95_ms",
            ms(stats.percentile(|s| s.round_trip_us, 0.95)),
        );
        dict.set("apply_p50_ms", ms(stats.percentile(|s| s.apply_us, 0.5)));
        dict.set("apply_p95_ms", ms(stats.percentile(|s| s.apply_us, 0.95)));
        dict.set("wait_p95_ms", ms(stats.percentile(|s| s.wait_us, 0.95)));
        dict.set("missed_pct", stats.missed_pct() as f64);
        dict.set("in_flight", scene.frame_sync.kick_time.is_some());
        dict.set("kick_blocked", scene.frame_sync.kick_blocked as i64);
        dict.set("late_outputs", scene.frame_sync.late_outputs as i64);
        dict
    }

    /// Whole-runner frame-sync counters since the last reset.
    #[func]
    fn get_frame_sync_stats(&self) -> VarDictionary {
        let mut dict = VarDictionary::new();
        let stats = &self.frame_sync_stats;
        dict.set(
            "tick_budget_ms",
            self.effective_tick_budget_us() as f64 / 1000.0,
        );
        dict.set(
            "foreground_scene_ids",
            PackedInt32Array::from_iter(stats.foreground.iter().map(|id| id.0)),
        );
        dict.set("frames", stats.frames as i64);
        dict.set("frames_with_wait", stats.frames_with_wait as i64);
        dict.set("missed_frames_total", stats.frames_missed as i64);
        dict.set("wait_total_ms", stats.wait_total_us as f64 / 1000.0);
        dict.set(
            "last_frame_wait_ms",
            stats.last_frame_wait_us as f64 / 1000.0,
        );
        dict.set("last_frame_missed", stats.last_frame_missed as i64);
        dict
    }

    /// Benchmark: clear the frame-sync accumulators at the start of a sampling window.
    #[func]
    fn reset_frame_sync_metrics(&mut self) {
        let foreground = std::mem::take(&mut self.frame_sync_stats.foreground);
        self.frame_sync_stats = FrameSyncStats {
            foreground,
            ..Default::default()
        };
        FRAME_SYNC_WAIT_US.store(0, Ordering::Relaxed);
    }

    /// Benchmark: `key=value` lines for the sampling window, then reset. Kept
    /// separate from `drain_state_timing` so the blocking wait is never
    /// attributed to an apply state.
    #[func]
    fn drain_frame_sync_metrics(&mut self) -> GString {
        let wait_us = FRAME_SYNC_WAIT_US.load(Ordering::Relaxed);
        let stats = &self.frame_sync_stats;
        let parcel = self.scenes.get(&self.current_parcel_scene_id);
        let parcel_p95 = |pick: fn(&super::tick_stats::TickSample) -> u32| {
            parcel
                .map(|scene| scene.tick_stats.percentile(pick, 0.95))
                .unwrap_or(0)
        };
        let out = format!(
            "frames={}\nframes_with_wait={}\nwait_total_us={}\nmissed_frames={}\nparcel_js_tick_p95_us={}\nparcel_round_trip_p95_us={}\nparcel_apply_p95_us={}\nparcel_missed_pct={:.1}\n",
            stats.frames,
            stats.frames_with_wait,
            wait_us,
            stats.frames_missed,
            parcel_p95(|s| s.js_tick_us),
            parcel_p95(|s| s.round_trip_us),
            parcel_p95(|s| s.apply_us),
            parcel.map(|scene| scene.tick_stats.missed_pct()).unwrap_or(0.0),
        );
        self.reset_frame_sync_metrics();
        GString::from(out.as_str())
    }
}

#[godot_api]
impl INode for SceneManager {
    fn init(base: Base<Node>) -> Self {
        let (thread_sender_to_main, main_receiver_from_thread) =
            std::sync::mpsc::sync_channel(1000);

        // Start the background memory-pressure monitor (issue #2002). Idempotent
        // and a no-op on platforms without an OOM killer to anticipate.
        crate::tools::memory_monitor::start();

        let mut base_ui = DclUiControl::new_alloc();
        base_ui.set_anchors_preset(LayoutPreset::FULL_RECT);
        base_ui.set_mouse_filter(MouseFilter::IGNORE);

        let canvas_size = base_ui.get_size();

        SceneManager {
            base,
            base_ui,
            ui_canvas_information: PbUiCanvasInformation::default(),

            scenes: HashMap::new(),
            pause: false,
            sorted_scene_ids: vec![],
            dying_scene_ids: vec![],
            crashed_scene_ids: vec![],
            global_scene_ids: vec![],
            abnormal_exits: HashMap::new(),
            memory_settle_frames: 0,
            memory_modal_active: false,
            memory_warning_dismissed: false,
            current_parcel_scene_id: SceneId(0),
            last_current_parcel_scene_id: SceneId::INVALID,

            main_receiver_from_thread,
            thread_sender_to_main,

            player_avatar_node: None,
            player_body_node: None,

            player_position: Vector2i::new(-1000, -1000),

            total_time_seconds_time: 0.0,
            begin_time: Instant::now(),
            console: Callable::invalid(),
            input_state: InputState::default(),
            last_hover_entity: None,
            last_proximity_entity: None,
            pointer_tooltips: VarArray::new(),
            highlighted_entity: None,
            interactable_area: Rect2i::from_components(
                0,
                0,
                canvas_size.x as i32,
                canvas_size.y as i32,
            ),
            safe_area: Rect2i::from_components(0, 0, canvas_size.x as i32, canvas_size.y as i32),
            viewport_center: Vector2::new(canvas_size.x * 0.5, canvas_size.y * 0.5),
            last_cursor_position: Vector2::new(canvas_size.x * 0.5, canvas_size.y * 0.5),
            cursor_position: Vector2::new(canvas_size.x * 0.5, canvas_size.y * 0.5),
            raycast_use_cursor_position: false,
            crosshair_screen_point: None,
            pointer_raycast_exclude: Array::new(),
            cached_raycast_query: PhysicsRayQueryParameters3D::new_gd(),
            last_avatar_under_crosshair: None,
            avatar_pointer_press_time: None,
            video_pointer_press_time: None,
            pointer_ray: None,
            pool_manager: RefCell::new(PoolManager::new()),
            current_loading_session: None,
            next_session_id: 0,
            loading_funnel: LoadingFunnel::default(),
            bench_disable_tweens: false,
            bench_disable_transforms: false,
            frame_sync_tick_budget_ms: -1.0,
            frame_sync_wait_forced_off: false,
            frame_kick_start: None,
            frame_ctx: None,
            frame_apply_spent_us: 0,
            frame_sync_stats: FrameSyncStats::default(),
            player_movement: Default::default(),
        }
    }

    fn ready(&mut self) {
        let callable_on_ui_resize = self.base().callable("_on_ui_resize");

        self.base_ui.connect("resized", &callable_on_ui_resize);
        self.base_ui
            .set_auto_translate_mode(AutoTranslateMode::DISABLED);
        self.base_ui.set_name("scenes_ui");
        self.ui_canvas_information = self.create_ui_canvas_information();

        // Initialize cached viewport center
        let viewport = self.base().get_viewport();
        if let Some(viewport) = viewport {
            let viewport_size = viewport.get_visible_rect();
            self.viewport_center =
                Vector2::new(viewport_size.size.x * 0.5, viewport_size.size.y * 0.5);
        }

        // Frame-locked scene ticks (frame_sync.rs): kick early in _process, after
        // the camera scripts; collect as the very last _process callback.
        self.base_mut()
            .set_process_priority(SCENE_MANAGER_KICK_PROCESS_PRIORITY);
        let mut collector = SceneFrameSyncCollector::new_alloc();
        collector.set_name("frame_sync_collector");
        self.base_mut().add_child(&collector);

        // Scene tests hard-block the scene thread inside the snapshot op for
        // seconds; waiting for their ticks would only stall the harness.
        if DclGlobal::singleton().bind().testing_scene_mode {
            self.frame_sync_wait_forced_off = true;
            self.frame_sync_tick_budget_ms = 0.0;
            tracing::info!("frame sync: scene tests run without the tick wait (budget 0)");
        }
    }

    /// Tell the memory monitor when the OS pauses us. The main-thread heartbeat
    /// stops on its own while the app is backgrounded (screen off, task switch),
    /// which is not a freeze — without this the stall detector reports one
    /// continuous "main thread UNRESPONSIVE" for as long as the screen is off.
    fn on_notification(&mut self, what: NodeNotification) {
        match what {
            NodeNotification::APPLICATION_PAUSED => {
                crate::tools::memory_monitor::APP_PAUSED.store(true, Ordering::Relaxed);
            }
            NodeNotification::APPLICATION_RESUMED => {
                crate::tools::memory_monitor::APP_PAUSED.store(false, Ordering::Relaxed);
            }
            _ => {}
        }
    }

    fn physics_process(&mut self, _delta: f64) {
        // Main-thread liveness heartbeat (issue #2002). Incremented unconditionally
        // at the very top, before any early-return, so the background memory
        // monitor can tell a real main-thread freeze (heartbeat stops) from a mere
        // paused/idle runner. Must stay the first statement here.
        crate::tools::memory_monitor::MAIN_THREAD_HEARTBEAT.fetch_add(1, Ordering::Relaxed);

        // Scene ticks are driven from `process` (the kick) and the collector node;
        // physics keeps input polling, the pointer raycast and the Lamport clock,
        // which the kick of the same iteration consumes.

        // Check loading session timeouts
        self.check_loading_timeouts();

        // Loading funnel: track peak pending assets and network throughput while a load is active.
        // Every PULSE_MS the tick returns a `progress` snapshot so a load that never completes
        // (user quits / client killed mid-load) still leaves its last-known state in Segment.
        if self.loading_funnel.is_active() {
            let (loaded, loading, mb_s) = self.loading_content_counts();
            if let Some(ev) = self
                .loading_funnel
                .note_tick(loading - loaded, mb_s, Instant::now())
            {
                self.emit_loading_events(vec![ev]);
            }
        }

        // SceneManager is owned by DclGlobal (autoload) and outlives the Explorer scene.
        // After change_scene_to_file (e.g. Sign Out), `player_avatar_node` becomes a
        // dangling reference until the next Explorer load reassigns it via set_player_node.
        // The pointer/raycast/tooltip block below derefs that node, so bail out here.
        let Some(player_avatar) = self.get_player_avatar_node() else {
            return;
        };

        // Note: Trigger area collision detection is now handled via PhysicsServer3D monitor callbacks
        // (area_set_monitor_callback). ENTER/EXIT events are processed in update_trigger_area.

        let changed_inputs = self
            .input_state
            .get_new_inputs(self.player_movement.driven_player_focused());
        let current_raycast = self.get_current_mouse_entity();

        // Extract scene entity result for pointer events system
        let current_pointer_raycast_result = match &current_raycast {
            Some(RaycastResult::SceneEntity(entity)) => Some(entity.clone()),
            _ => None,
        };

        // Handle avatar detection
        match &current_raycast {
            Some(RaycastResult::Avatar(avatar)) => {
                // The fresh `avatar` from raycast is alive, so calling instance_id() on it
                // is safe; we never deref the previously-stored value.
                let avatar_id = avatar.instance_id();
                let avatar_changed = self.last_avatar_under_crosshair != Some(avatar_id);

                if avatar_changed {
                    self.last_avatar_under_crosshair = Some(avatar_id);

                    // Update Global.selected_avatar directly
                    if let Some(mut global) = DclGlobal::try_singleton() {
                        global.bind_mut().selected_avatar = Some(avatar_id);
                    }

                    // Emit signal for tooltip change
                    self.base_mut().emit_signal("pointer_tooltip_changed", &[]);
                }

                // Handle pointer press/release on avatar for profile opening
                // Check for pointer press (start timing)
                if changed_inputs.contains(&(InputAction::IaPointer, true)) {
                    // Record the time when pointer was pressed
                    self.avatar_pointer_press_time = Some(Instant::now());
                }

                // Check for pointer release (open profile if within time limit)
                if changed_inputs.contains(&(InputAction::IaPointer, false)) {
                    // Only open profile if:
                    // 1. We have a recorded press time
                    // 2. The release is within 1 second of the press
                    // 3. UI has focus
                    if let Some(press_time) = self.avatar_pointer_press_time {
                        let press_duration = Instant::now().duration_since(press_time);

                        // Check if release is within 1 second
                        if press_duration < Duration::from_secs(1) {
                            // Check if UI has focus using the Global singleton
                            let ui_has_focus = if let Some(global) = DclGlobal::try_singleton() {
                                global.bind().ui_has_focus()
                            } else {
                                true // Default to true if global not available
                            };

                            let passport_disabled: bool =
                                avatar.get("passport_disabled").try_to().unwrap_or(false);

                            if ui_has_focus && !passport_disabled {
                                // Emit open_profile_by_avatar signal on the Global singleton
                                if let Some(mut global) = DclGlobal::try_singleton() {
                                    global.emit_signal(
                                        "open_profile_by_avatar",
                                        &[avatar.to_variant()],
                                    );
                                }
                            }
                        }

                        // Clear the press time after handling release
                        self.avatar_pointer_press_time = None;
                    }
                }
            }
            None | Some(RaycastResult::SceneEntity(_)) => {
                // Clear avatar selection if we're not hovering over an avatar
                if self.last_avatar_under_crosshair.is_some() {
                    self.last_avatar_under_crosshair = None;

                    // Clear the press time since we're no longer hovering over an avatar
                    self.avatar_pointer_press_time = None;

                    // Clear Global.selected_avatar
                    if let Some(mut global) = DclGlobal::try_singleton() {
                        global.bind_mut().selected_avatar = None;
                    }

                    // Emit signal for tooltip change
                    self.base_mut().emit_signal("pointer_tooltip_changed", &[]);
                }
            }
        }

        // A video screen is an entity whose material samples a VideoPlayer. A short
        // ia_pointer press→release on one opens the focus mode, like the passport above.
        let raycast_screen = current_pointer_raycast_result.as_ref().and_then(|raycast| {
            self.scenes
                .get(&raycast.scene_id)?
                .video_player_for_entity(&raycast.entity_id)
        });
        let bounds_screen = match raycast_screen {
            Some(_) => None,
            None => self.video_screen_along_pointer_ray(&current_pointer_raycast_result),
        };
        // The client claims IA_POINTER on a playing screen under the crosshair, whether the
        // collider hit is the screen itself or its click box (an entity related to the
        // screen, or any collider on its surface): the scene keeps hover and the other
        // buttons, but a tap means focus mode even where the scene bound its own handler to
        // the pointer (the Genesis Plaza theatre's camera mode).
        let claimed_pointer = raycast_screen.is_some()
            || match (
                current_pointer_raycast_result.as_ref(),
                bounds_screen.as_ref(),
            ) {
                (Some(hit), Some((distance, scene_id, screen_entity, _))) => {
                    (hit.hit.length - distance).abs() <= VIDEO_CLICK_BOX_TOLERANCE
                        || (hit.scene_id == *scene_id
                            && self.scenes.get(scene_id).is_some_and(|scene| {
                                scene.is_click_box_of(&hit.entity_id, screen_entity)
                            }))
                }
                _ => false,
            };
        let hovered_video_player =
            raycast_screen.or_else(|| bounds_screen.map(|(_, _, _, video_player)| video_player));
        match hovered_video_player.as_ref() {
            Some(video_player) => {
                if changed_inputs.contains(&(InputAction::IaPointer, true)) {
                    self.video_pointer_press_time = Some(Instant::now());
                }
                if changed_inputs.contains(&(InputAction::IaPointer, false)) {
                    if let Some(press_time) = self.video_pointer_press_time.take() {
                        let ui_has_focus = DclGlobal::try_singleton()
                            .is_none_or(|global| global.bind().ui_has_focus());
                        if press_time.elapsed() < Duration::from_secs(1) && ui_has_focus {
                            self.base_mut()
                                .emit_signal("open_video_focus_mode", &[video_player.to_variant()]);
                        }
                    }
                }
            }
            None => self.video_pointer_press_time = None,
        }

        let player_position = player_avatar.get_global_position();
        let camera_and_viewport = self.base().get_viewport().and_then(|viewport| {
            let size = viewport.get_visible_rect().size;
            viewport.get_camera_3d().map(|camera| (camera, size))
        });
        let pointing_at_cursor = current_pointer_raycast_result
            .as_ref()
            .is_some_and(|raycast| {
                get_entity_pointer_event(&self.scenes, &raycast.scene_id, &raycast.entity_id)
                    .is_some_and(|pe| pe.has_any_pointer_event_without_proximity())
            });

        pointer_events_system(
            &mut self.scenes,
            &changed_inputs,
            &current_pointer_raycast_result,
            player_position,
            &camera_and_viewport,
            &mut self.last_proximity_entity,
            &mut self.last_hover_entity,
            claimed_pointer,
        );

        let mut tooltips = VarArray::new();
        let mut new_highlighted: Option<Gd<Node3D>> = None;
        if let Some(raycast) = current_pointer_raycast_result.as_ref() {
            let mut should_highlight = false;
            // Player distance to the hovered entity, for the feedback range gate
            // (so the overlay respects max_player_distance, matching cursor events).
            let feedback_player_distance = entity_player_distance(
                &self.scenes,
                &raycast.scene_id,
                &raycast.entity_id,
                player_position,
            );
            if let Some(pointer_events) =
                get_entity_pointer_event(&self.scenes, &raycast.scene_id, &raycast.entity_id)
            {
                for pointer_event in pointer_events.pointer_events.iter() {
                    if pointer_event.interaction_type == Some(i32::from(InteractionType::Proximity))
                    {
                        continue;
                    }
                    if let Some(info) = pointer_event.event_info.as_ref() {
                        let show_feedback = info.show_feedback.as_ref().unwrap_or(&true);
                        if !show_feedback
                            || !event_info_in_range(
                                info.max_distance,
                                info.max_player_distance,
                                raycast.hit.length,
                                feedback_player_distance,
                            )
                        {
                            continue;
                        }

                        // show_highlight (default true) gates the hover outline. show_feedback
                        // was already checked above, so disabling it suppresses the highlight too.
                        if *info.show_highlight.as_ref().unwrap_or(&true) {
                            should_highlight = true;
                        }

                        let input_action =
                            InputAction::from_i32(*info.button.as_ref().unwrap_or(&0))
                                .unwrap_or(InputAction::IaAny);
                        // The pointer prompt on a claimed screen is the client's (below); an
                        // IA_ANY handler stays reachable through the other buttons but its
                        // prompt would read as a second pointer prompt.
                        if claimed_pointer
                            && matches!(input_action, InputAction::IaPointer | InputAction::IaAny)
                        {
                            continue;
                        }

                        let is_pet_up = pointer_event.event_type == PointerEventType::PetUp as i32;
                        let is_pet_down =
                            pointer_event.event_type == PointerEventType::PetDown as i32;
                        if is_pet_up || is_pet_down {
                            let text = if let Some(text) = info.hover_text.as_ref() {
                                text.to_godot()
                            } else {
                                GString::from("Interact")
                            };

                            let input_action_gstr = GString::from(input_action.as_str_name());

                            let dict = tooltips.iter_shared().find_map(|tooltip| {
                                let dictionary = tooltip.to::<VarDictionary>();
                                dictionary.get("action").and_then(|action| {
                                    if action.to_string() == input_action_gstr.to_string() {
                                        Some(dictionary.clone())
                                    } else {
                                        None
                                    }
                                })
                            });

                            let exists = dict.is_some();
                            let mut dict = dict.unwrap_or_else(VarDictionary::new);

                            if is_pet_down {
                                dict.set("text_pet_down", text.clone());
                            } else if is_pet_up {
                                dict.set("text_pet_up", text.clone());
                            }

                            dict.set("action", input_action_gstr.clone());

                            if !exists {
                                tooltips.push(&dict.to_variant());
                            }
                        }
                    }
                }
            }

            // Resolve the entity's Node3D after the pointer_events borrow ends.
            if should_highlight {
                if let Some(node) = self.scenes.get(&raycast.scene_id).and_then(|scene| {
                    scene
                        .godot_dcl_scene
                        .get_node_or_null_3d(&raycast.entity_id)
                }) {
                    new_highlighted = Some(node.clone());
                }
            }
        }

        // Add proximity tooltip for the closest entity within max_player_distance
        if !pointing_at_cursor {
            if let Some((scene_id, entity_id)) =
                find_active_proximity_entity(&self.scenes, player_position, &camera_and_viewport)
            {
                if let Some(pointer_events) =
                    get_entity_pointer_event(&self.scenes, &scene_id, &entity_id)
                {
                    let proximity_type = i32::from(InteractionType::Proximity);
                    for pe in pointer_events.pointer_events.iter() {
                        if pe.interaction_type != Some(proximity_type) {
                            continue;
                        }
                        let Some(ref info) = pe.event_info else {
                            continue;
                        };
                        let show_feedback = info.show_feedback.unwrap_or(true);
                        if !show_feedback {
                            continue;
                        }
                        let is_pet_down = pe.event_type == PointerEventType::PetDown as i32;
                        let is_pet_up = pe.event_type == PointerEventType::PetUp as i32;
                        if !is_pet_down && !is_pet_up {
                            continue;
                        }
                        let text = info.hover_text.as_deref().unwrap_or("Interact").to_godot();
                        let input_action = InputAction::from_i32(info.button.unwrap_or(0))
                            .unwrap_or(InputAction::IaAny);
                        let mut dict = VarDictionary::new();
                        if is_pet_down {
                            dict.set("text_pet_down", text);
                        } else {
                            dict.set("text_pet_up", text);
                        }
                        dict.set("action", GString::from(input_action.as_str_name()));
                        tooltips.push(&dict.to_variant());
                        break;
                    }
                }
            }
        }

        // Add avatar profile tooltip if there's an avatar under crosshair with a valid ID
        // Skip AvatarShapes (NPCs from scenes) which don't have valid profile IDs
        // Skip avatars inside an AvatarModifierArea with DisablePassports
        if let Some(RaycastResult::Avatar(avatar)) = &current_raycast {
            // Check if avatar has a valid avatar_id (non-empty and not just "npc-*")
            let avatar_id: GString = avatar.get("avatar_id").try_to().unwrap_or_default();
            let is_avatar_shape: bool = avatar.get("is_avatar_shape").try_to().unwrap_or(false);
            let passport_disabled: bool = avatar.get("passport_disabled").try_to().unwrap_or(false);
            if !is_avatar_shape && !avatar_id.is_empty() && !passport_disabled {
                let mut profile_dict = VarDictionary::new();
                // A translation key, resolved in tooltip_label.gd. The tooltip label cannot
                // auto-translate (it normally carries creator-authored PointerEvents text), and
                // explorer.gd matches this same value to honour the "Hide View Profile" setting.
                profile_dict.set("text_pet_down", "TOOLTIP_VIEW_PROFILE");
                profile_dict.set("action", "ia_pointer");
                tooltips.push(&profile_dict.to_variant());
            }
        }

        if hovered_video_player.is_some() {
            let mut focus_dict = VarDictionary::new();
            // A translation key resolved in tooltip_label.gd, like TOOLTIP_VIEW_PROFILE.
            focus_dict.set("text_pet_down", "TOOLTIP_FOCUS_MODE");
            focus_dict.set("action", "ia_pointer");
            tooltips.push(&focus_dict.to_variant());
        }

        let tooltips_changed = self.pointer_tooltips != tooltips;
        let highlight_changed = self.highlighted_entity != new_highlighted;
        if tooltips_changed {
            self.pointer_tooltips = tooltips;
        }
        if highlight_changed {
            self.highlighted_entity = new_highlighted;
        }
        if tooltips_changed || highlight_changed {
            self.base_mut().emit_signal("pointer_tooltip_changed", &[]);
        }

        GLOBAL_TICK_NUMBER.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }

    /// KICK: first `_process` callback after the camera scripts (see
    /// SCENE_MANAGER_KICK_PROCESS_PRIORITY). Applies the outputs the foreground
    /// scenes sent, replies with this frame's renderer state so their `onUpdate`
    /// runs while the rest of the frame is processed, and runs the background
    /// scheduler. The collect phase (`frame_sync_collect_phase`) closes the frame.
    fn process(&mut self, delta: f64) {
        self.frame_kick_start = None;
        self.frame_ctx = None;
        self.frame_apply_spent_us = 0;

        let camera = self.base().get_viewport().and_then(|x| x.get_camera_3d());
        crate::godot_classes::scene_animation_throttle::tick(camera.as_ref(), delta);

        // Scene time advances with rendered frames for every scene, kicked or not:
        // the accumulated delta ships with the scene's next reply as onUpdate(dt).
        for scene in self.scenes.values_mut() {
            scene.frame_sync.pending_dt_seconds += delta as f32;
        }

        // Scene teardown must always make progress, even when the runner is paused
        // (the lobby pauses it) or the player avatar is gone (post sign-out). The
        // early-returns below would otherwise skip the kill state machine, leaving
        // scenes marked ToKill on sign-out / realm change alive forever with live
        // V8/Deno threads. Reaping here guarantees background teardown either way.
        self.reap_dying_scenes();

        // Act on memory pressure detected by the background monitor (issue #2002).
        // Runs even while paused (the lobby pauses the runner) because a heavy
        // scene can be loading behind the loading screen — exactly when an OOM
        // kill strikes.
        self.handle_memory_pressure();

        if self.pause {
            return;
        }

        // SceneManager outlives the Explorer scene (autoload singleton). When the user
        // signs out via change_scene_to_file, player_avatar_node becomes a dangling
        // reference until the next Explorer load reassigns it via set_player_node.
        let Some(player_avatar) = self.get_player_avatar_node() else {
            return;
        };

        self.player_movement.start_frame(delta as f32);

        let kick_start = Instant::now();
        let start_time_us = (kick_start - self.begin_time).as_micros() as i64;
        self.total_time_seconds_time += delta as f32;

        self.receive_from_thread();
        self.kill_unresponsive_scenes(delta as f32);

        let ctx = self.build_frame_context(&player_avatar);

        let player_parcel_position = Vector2i::new(
            (ctx.player_global_transform.origin.x / 16.0).floor() as i32,
            (-ctx.player_global_transform.origin.z / 16.0).floor() as i32,
        );
        if player_parcel_position != self.player_position {
            self.compute_scene_distance();
            self.player_position = player_parcel_position;
        }
        if self.current_parcel_scene_id != self.last_current_parcel_scene_id {
            self.on_current_parcel_scene_changed();
        }

        self.frame_kick_start = Some(kick_start);
        // The replies cast rays from entities that hang from the player and the camera.
        self.sync_player_camera_reflectors();
        let foreground = self.foreground_scene_ids();
        let mut scene_to_remove: HashSet<SceneId> = HashSet::new();
        for scene_id in foreground.iter() {
            self.kick_foreground_scene(scene_id, &ctx, &mut scene_to_remove);
        }

        self.run_background_scheduler(
            &ctx,
            start_time_us,
            start_time_us + MAX_TIME_PER_SCENE_TICK_US,
            &foreground,
            &mut scene_to_remove,
        );
        self.frame_ctx = Some(ctx);
        self.frame_sync_stats.foreground = foreground;

        // Process loading session updates from all scenes
        self.update_loading_session_from_scenes();

        // Explicitly-killed scenes are advanced by reap_dying_scenes() at the top
        // of this function (so they tear down even while paused). Here we only
        // collect scenes that exited while still Alive (thread finished without a
        // kill signal); they are freed by the drain loop below.

        // Periodic pool health check and stats logging (handled by PoolManager)
        self.pool_manager.borrow_mut().tick();

        for scene_id in scene_to_remove.iter() {
            self.finalize_scene_removal(scene_id);
        }
    }
}
