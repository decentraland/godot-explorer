use std::sync::Arc;

use godot::{
    classes::{node::ProcessMode, Engine, Os},
    obj::Singleton,
    prelude::*,
};

use crate::{
    analytics::metrics::Metrics,
    auth::{dcl_player_identity::DclPlayerIdentity, ethereum_provider::EthereumProvider},
    avatars::avatar_scene::AvatarScene,
    comms::communication_manager::CommunicationManager,
    content::content_provider::ContentProvider,
    dcl::common::{set_scene_log_enabled, set_scene_perf_warnings_enabled},
    godot_classes::dcl_avatar::DclAvatar,
    http_request::rust_http_queue_requester::RustHttpQueueRequester,
    profile::profile_service::ProfileService,
    scene_runner::{scene_manager::SceneManager, tokio_runtime::TokioRuntime},
    test_runner::testing_tools::DclTestingTools,
    tools::network_inspector::{NetworkInspector, NetworkInspectorSender},
};

#[cfg(feature = "use_memory_debugger")]
use crate::tools::memory_debugger::MemoryDebugger;

#[cfg(feature = "use_memory_debugger")]
use crate::tools::benchmark_report::BenchmarkReport;

/// How long the scene-input poller keeps forwarding after the last joypad
/// activity, so the release edge of a tap isn't dropped with the press.
const JOYPAD_INPUT_WINDOW: std::time::Duration = std::time::Duration::from_millis(250);

use super::{
    dcl_cli::DclCli, dcl_config::DclConfig,
    dcl_dynamic_graphics_manager::DclDynamicGraphicsManager, dcl_realm::DclRealm,
    dcl_social_blacklist::DclSocialBlacklist, dcl_social_service::DclSocialService,
    dcl_tokio_rpc::DclTokioRpc, portables::DclPortableExperienceController,
};

#[cfg(target_os = "android")]
mod android {
    use crate::tools::godot_logger::{
        create_reload_filter, should_pipe_to_godot, GodotTracingLayer,
    };
    use tracing_subscriber::fmt::format::FmtSpan;
    use tracing_subscriber::prelude::*;
    use tracing_subscriber::{self, registry};

    pub fn init_logger() {
        let pipe_to_godot = should_pipe_to_godot();
        let filter_layer = create_reload_filter("info");

        if pipe_to_godot {
            registry().with(filter_layer).with(GodotTracingLayer).init();
        } else {
            let android_layer = paranoid_android::layer(env!("CARGO_PKG_NAME"))
                .with_span_events(FmtSpan::CLOSE)
                .with_thread_names(true)
                .with_ansi(false);
            registry().with(filter_layer).with(android_layer).init();
        }
    }
}

#[cfg(target_os = "ios")]
mod ios {
    use crate::tools::godot_logger::{
        create_reload_filter, should_pipe_to_godot, GodotTracingLayer, MessageVisitor,
    };
    use tracing_subscriber::prelude::*;
    use tracing_subscriber::registry;

    /// A tracing layer that uses the `oslog` crate to write to Apple's Unified Logging.
    /// Unlike `tracing-oslog`, the `oslog` crate uses `%{public}s` in its C wrapper,
    /// so messages are fully visible in Console.app instead of showing `<private>`.
    struct IosOsLogLayer {
        logger: oslog::OsLog,
    }

    impl<S: tracing::Subscriber> tracing_subscriber::layer::Layer<S> for IosOsLogLayer {
        fn on_event(
            &self,
            event: &tracing::Event<'_>,
            _ctx: tracing_subscriber::layer::Context<'_, S>,
        ) {
            let metadata = event.metadata();
            let level = metadata.level();
            let target = metadata.target();
            let file = metadata.file().unwrap_or("unknown");
            let line = metadata.line().unwrap_or(0);

            let mut visitor = MessageVisitor::default();
            event.record(&mut visitor);

            let formatted = format!(
                "[{}] [{}] {} ({}:{})",
                level, target, visitor.message, file, line
            );

            let oslog_level = match *level {
                tracing::Level::ERROR | tracing::Level::WARN => oslog::Level::Error,
                tracing::Level::INFO => oslog::Level::Info,
                tracing::Level::DEBUG | tracing::Level::TRACE => oslog::Level::Debug,
            };
            self.logger.with_level(oslog_level, &formatted);
        }
    }

    pub fn init_logger() {
        let pipe_to_godot = should_pipe_to_godot();
        let filter_layer = create_reload_filter("info");
        // Feed all Rust log levels (incl. WARN/ERROR) into the log-stream hub
        // directly — Godot's console output never reaches stdout on iOS, and the
        // custom Godot logger only sees `print`/`log_message`, not errors.
        let hub_layer = crate::tools::log_stream::LogHubLayer::new();

        if pipe_to_godot {
            registry()
                .with(filter_layer)
                .with(GodotTracingLayer)
                .with(hub_layer)
                .init();
        } else {
            let oslog_layer = IosOsLogLayer {
                logger: oslog::OsLog::new(env!("CARGO_PKG_NAME"), "default"),
            };
            registry()
                .with(filter_layer)
                .with(oslog_layer)
                .with(hub_layer)
                .init();
        }
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop {
    use crate::tools::godot_logger::{
        create_reload_filter, should_pipe_to_godot, GodotTracingLayer,
    };
    use tracing_subscriber::prelude::*;
    use tracing_subscriber::registry;

    pub fn init_logger() {
        let pipe_to_godot = should_pipe_to_godot();
        let filter_layer = create_reload_filter("warn");

        if pipe_to_godot {
            registry()
                .with(filter_layer)
                .with(GodotTracingLayer)
                .try_init()
                .ok();
        } else {
            let fmt_layer = tracing_subscriber::fmt::layer();
            registry()
                .with(filter_layer)
                .with(fmt_layer)
                .try_init()
                .ok();
        }
    }
}

#[derive(GodotClass)]
#[class(base=Node)]
pub struct DclGlobal {
    _base: Base<Node>,

    #[var]
    pub config: Gd<DclConfig>,
    #[var]
    pub scene_runner: Gd<SceneManager>,
    #[var]
    pub comms: Gd<CommunicationManager>,
    #[var]
    pub avatars: Gd<AvatarScene>,
    #[var]
    pub tokio_runtime: Gd<TokioRuntime>,
    #[var]
    pub realm: Gd<DclRealm>,
    #[var]
    pub portable_experience_controller: Gd<DclPortableExperienceController>,
    #[var]
    pub testing_tools: Gd<DclTestingTools>,
    #[var]
    pub preview_mode: bool,
    #[var]
    pub testing_scene_mode: bool,
    #[var]
    pub fixed_skybox_time: bool,
    #[var]
    pub player_identity: Gd<DclPlayerIdentity>,
    #[var]
    pub content_provider: Gd<ContentProvider>,
    #[var(get)]
    pub http_requester: Gd<RustHttpQueueRequester>,
    #[var]
    pub dcl_tokio_rpc: Gd<DclTokioRpc>,

    pub ethereum_provider: Arc<EthereumProvider>,

    #[var]
    pub metrics: Gd<Metrics>,

    #[var]
    pub renderer_version: GString,

    pub is_mobile: bool,

    // Refreshed by any on-screen touch-button (joypad) activity, press or
    // release, to now+250ms. Lets the scene-input poller forward synthetic
    // actions on desktop even when the mouse isn't captured — including the
    // release frame itself, so PET_UP edges aren't dropped (power-lock bug).
    pub joypad_input_active_until: Option<std::time::Instant>,

    pub is_android: bool,

    pub is_ios: bool,

    pub is_virtual_mobile: bool,

    #[var]
    pub has_javascript_debugger: bool,

    #[var]
    pub network_inspector: Gd<NetworkInspector>,

    #[var]
    pub scene_inspector_dispatcher: Gd<crate::tools::scene_inspector::SceneInspectorDispatcher>,

    #[var]
    pub social_blacklist: Gd<DclSocialBlacklist>,

    #[var]
    pub social_service: Gd<DclSocialService>,

    #[cfg(feature = "use_memory_debugger")]
    #[var]
    pub memory_debugger: Gd<MemoryDebugger>,

    #[cfg(feature = "use_memory_debugger")]
    #[var]
    pub benchmark_report: Gd<BenchmarkReport>,

    #[var(get)]
    pub profile_service: Gd<ProfileService>,

    #[var(get)]
    pub cli: Gd<DclCli>,

    #[var(get)]
    pub dynamic_graphics_manager: Gd<DclDynamicGraphicsManager>,

    // Stored as InstanceId, not Gd<DclAvatar>: the underlying Node3D may be freed
    // between physics ticks. Resolve via get_selected_avatar() to drop stale ids.
    pub selected_avatar: Option<InstanceId>,

    // Scene Inspector active flag — set from GDScript when deeplink/CLI activates the Scene Inspector.
    // Checked by scene_manager when spawning scenes to decide if they should be instrumented.
    #[var]
    pub scene_inspector_active: bool,

    // Input modifier state - set by scenes via PBInputModifier component on PLAYER entity
    #[var]
    pub input_modifier_disable_all: bool,
    #[var]
    pub input_modifier_disable_walk: bool,
    #[var]
    pub input_modifier_disable_jog: bool,
    #[var]
    pub input_modifier_disable_run: bool,
    #[var]
    pub input_modifier_disable_jump: bool,
    #[var]
    pub input_modifier_disable_emote: bool,
    #[var]
    pub input_modifier_disable_double_jump: bool,
    #[var]
    pub input_modifier_disable_gliding: bool,

    // On-screen touch controls - set by scenes via PBTouchScreenControls on the ROOT entity.
    // `touch_controls_active` is true while the component is present. `touch_controls_inputs`
    // is a denylist of per-button overrides (each a dictionary {action, hide, icon}); buttons
    // not listed keep their default (shown). `touch_controls_main_action` is the godot action
    // name for the large central button (empty = keep default jump).
    #[var]
    pub touch_controls_active: bool,
    #[var]
    pub touch_controls_hide_joystick: bool,
    #[var]
    pub touch_controls_hide_crosshair: bool,
    #[var]
    pub touch_controls_main_action: GString,
    #[var]
    pub touch_controls_inputs: VarArray,

    // SDK-controlled skybox time - set by scenes via PBSkyboxTime component on ROOT entity
    #[var]
    pub sdk_skybox_time_active: bool,
    #[var]
    pub sdk_skybox_fixed_time: u32,
    #[var]
    pub sdk_skybox_transition_forward: bool,

    // SDK scene skybox (PBSkybox/PBSun/PBEnvironmentFog on the ROOT entity of the
    // current parcel scene). `sdk_skybox_config` is the override map as JSON, empty
    // when the scene sets none; `sdk_skybox_scene_id` is the scene it belongs to, so
    // the component is re-published when the player walks into the scene again.
    #[var]
    pub sdk_skybox_active: bool,
    #[var]
    pub sdk_skybox_config: GString,
    #[var]
    pub sdk_skybox_scene_id: i32,
}

#[godot_api]
impl INode for DclGlobal {
    fn init(base: Base<Node>) -> Self {
        #[cfg(feature = "use_deno")]
        crate::dcl::js::init_runtime();

        #[cfg(target_os = "android")]
        android::init_logger();

        #[cfg(target_os = "ios")]
        ios::init_logger();

        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        desktop::init_logger();

        tracing::info!(
            "DclGlobal init invoked version={}",
            env!("GODOT_EXPLORER_VERSION")
        );

        log_panics::init();
        crate::tools::last_panic::install_hook();

        // Scene Inspector is initialized lazily when the first scene with
        // --scene-inspector enabled is spawned (see scene_thread in dcl/js/mod.rs).

        // Initialize Rust classes
        let mut avatars: Gd<AvatarScene> = AvatarScene::new_alloc();
        let mut comms: Gd<CommunicationManager> = CommunicationManager::new_alloc();
        let mut scene_runner: Gd<SceneManager> = SceneManager::new_alloc();
        let mut tokio_runtime: Gd<TokioRuntime> = TokioRuntime::new_alloc();
        let mut content_provider: Gd<ContentProvider> = ContentProvider::new_alloc();
        let mut network_inspector: Gd<NetworkInspector> = NetworkInspector::new_alloc();
        let mut scene_inspector_dispatcher: Gd<
            crate::tools::scene_inspector::SceneInspectorDispatcher,
        > = crate::tools::scene_inspector::SceneInspectorDispatcher::new_alloc();
        let mut social_blacklist: Gd<DclSocialBlacklist> = DclSocialBlacklist::new_alloc();
        let mut social_service: Gd<DclSocialService> = DclSocialService::new_alloc();

        #[cfg(feature = "use_memory_debugger")]
        let mut memory_debugger: Gd<MemoryDebugger> = MemoryDebugger::new_alloc();

        #[cfg(feature = "use_memory_debugger")]
        let mut benchmark_report: Gd<BenchmarkReport> = BenchmarkReport::new_alloc();

        let mut metrics: Gd<Metrics> = Metrics::new_alloc();
        let mut cli: Gd<DclCli> = DclCli::new_alloc();
        let mut dynamic_graphics_manager: Gd<DclDynamicGraphicsManager> =
            DclDynamicGraphicsManager::new_alloc();

        // For now, keep using base Rust classes - GDScript extensions will be created in global.gd
        let mut realm: Gd<DclRealm> = DclRealm::new_alloc();
        let mut dcl_tokio_rpc: Gd<DclTokioRpc> = DclTokioRpc::new_alloc();
        let mut player_identity: Gd<DclPlayerIdentity> = DclPlayerIdentity::new_alloc();
        let mut testing_tools: Gd<DclTestingTools> = DclTestingTools::new_alloc();
        let mut portable_experience_controller: Gd<DclPortableExperienceController> =
            DclPortableExperienceController::new_alloc();

        // Arm the boot-log ring as early as possible — gated by a configured
        // scene-inspector target (debug/dev only; the export plugin bakes it only
        // in debug, prod never has it) — so any early boot logs, which fire before
        // `global.gd` can arm it, are captured into the ring and flushed when a
        // consumer subscribes. The Rust tracing layer is already installed
        // (init_logger above) and `push_early_log` needs no sender, so no
        // capture-sink install is required here; `global.gd` installs the
        // Godot/native sinks at `_ready`. Without this, iOS misses these early
        // logs (they're os_log-only and pre-arming).
        if !cli.bind().scene_inspector.is_empty() {
            crate::tools::scene_inspector::set_early_log_capture(true);
        }

        tokio_runtime.set_name("tokio_runtime");

        if let Some(handle) = tokio_runtime.bind().try_get_handle() {
            crate::utils::clock::spawn_background_sync(handle);
        }

        scene_runner.set_name("scene_runner");
        scene_runner.set_process_mode(ProcessMode::DISABLED);
        comms.set_name("comms");
        avatars.set_name("avatar_scene");
        realm.set_name("realm");
        dcl_tokio_rpc.set_name("dcl_tokio_rpc");
        player_identity.set_name("player_identity");
        testing_tools.set_name("testing_tool");
        content_provider.set_name("content_provider");
        portable_experience_controller.set_name("portable_experience_controller");
        network_inspector.set_name("network_inspector");
        scene_inspector_dispatcher.set_name("scene_inspector_dispatcher");

        // Register the global Scene Inspector sender so Rust scene threads can push entries
        let _ = crate::tools::scene_inspector::set_global_sender(
            scene_inspector_dispatcher.bind().get_sender(),
        );
        social_blacklist.set_name("social_blacklist");
        social_service.set_name("social_service");

        #[cfg(feature = "use_memory_debugger")]
        memory_debugger.set_name("memory_debugger");

        #[cfg(feature = "use_memory_debugger")]
        benchmark_report.set_name("benchmark_report");

        metrics.set_name("metrics");
        cli.set_name("cli");
        dynamic_graphics_manager.set_name("dynamic_graphics_manager");

        // Use CLI singleton for parsing
        let (
            testing_scene_mode,
            preview_mode,
            developer_mode,
            fixed_skybox_time,
            force_mobile,
            only_no_optimized,
        ) = {
            let cli_bind = cli.bind();
            (
                cli_bind.scene_test_mode,
                cli_bind.preview_mode,
                cli_bind.developer_mode,
                cli_bind.fixed_skybox_time,
                cli_bind.force_mobile,
                cli_bind.only_no_optimized,
            )
        };

        // If --only-no-optimized flag is set, disable optimized wearable/emote loading
        if only_no_optimized {
            tracing::info!("--only-no-optimized: Disabling optimized wearable/emote loading");
            content_provider
                .bind_mut()
                .set_optimized_wearable_base_url(GString::new());
        }

        set_scene_log_enabled(preview_mode || testing_scene_mode || developer_mode);
        // Creator-facing frame-sync warnings: preview sessions only; explorer.gd
        // refines this with the scene-stats availability once the HUD exists.
        set_scene_perf_warnings_enabled(preview_mode);

        let is_mobile = Os::singleton().has_feature("mobile") || force_mobile;
        let is_android = std::env::consts::OS == "android";
        let is_ios = std::env::consts::OS == "ios";

        // For now, use base class - ConfigData will be created in global.gd
        let config = DclConfig::new_gd();

        Self {
            _base: base,
            is_mobile,
            joypad_input_active_until: None,
            is_android,
            is_ios,
            is_virtual_mobile: false,
            scene_runner,
            comms,
            avatars,
            tokio_runtime,
            testing_tools,
            realm,
            portable_experience_controller,
            preview_mode,
            testing_scene_mode,
            fixed_skybox_time,
            dcl_tokio_rpc,
            player_identity,
            content_provider,
            http_requester: RustHttpQueueRequester::new_gd(),
            config,
            ethereum_provider: Arc::new(EthereumProvider::new()),
            metrics,
            renderer_version: env!("GODOT_EXPLORER_VERSION").into(),
            network_inspector,
            scene_inspector_dispatcher,
            social_blacklist,
            social_service,

            #[cfg(feature = "use_memory_debugger")]
            memory_debugger,

            #[cfg(feature = "use_memory_debugger")]
            benchmark_report,

            profile_service: ProfileService::new_gd(),

            #[cfg(feature = "enable_inspector")]
            has_javascript_debugger: true,
            #[cfg(not(feature = "enable_inspector"))]
            has_javascript_debugger: false,
            cli,
            dynamic_graphics_manager,
            selected_avatar: None,

            scene_inspector_active: false,

            // Input modifiers start as false (no modification)
            input_modifier_disable_all: false,
            input_modifier_disable_walk: false,
            input_modifier_disable_jog: false,
            input_modifier_disable_run: false,
            input_modifier_disable_jump: false,
            input_modifier_disable_emote: false,
            input_modifier_disable_double_jump: false,
            input_modifier_disable_gliding: false,

            // On-screen touch controls start inactive (default joystick + gamepad shown)
            touch_controls_active: false,
            touch_controls_hide_joystick: false,
            touch_controls_hide_crosshair: false,
            touch_controls_main_action: GString::new(),
            touch_controls_inputs: VarArray::new(),

            // SDK skybox time starts as inactive
            sdk_skybox_time_active: false,
            sdk_skybox_fixed_time: 0,
            sdk_skybox_transition_forward: true,
            sdk_skybox_active: false,
            sdk_skybox_config: GString::new(),
            sdk_skybox_scene_id: -1,
        }
    }
}

#[godot_api]
impl DclGlobal {
    #[signal]
    fn sdk_skybox_time_active_changed(is_active: bool);

    #[signal]
    fn sdk_skybox_changed(config_json: GString, scene_id: i32);

    #[func]
    fn set_scene_log_enabled(&self, enabled: bool) {
        set_scene_log_enabled(enabled);
    }

    /// Creator-facing scene performance warnings on the in-app console (slow
    /// `onUpdate` / missed frames, see scene_manager.rs). Preview-only.
    #[func]
    fn set_scene_perf_warnings_enabled(&self, enabled: bool) {
        set_scene_perf_warnings_enabled(enabled);
    }

    /// Logging self-test for the **Rust stack**: emit every `tracing` level plus
    /// raw `println!`/`eprintln!`, so the unified channel + Sentry pipeline can be
    /// verified end-to-end. Called from GDScript's `_run_logging_selftest()` when
    /// `--test-logging` / `?test-logging=true` is set. ERROR/WARN additionally
    /// exercise the Godot→Sentry path; `println!`/`eprintln!` exercise the iOS fd
    /// capture (they never go through `tracing`).
    #[func]
    fn test_logging(&self) {
        tracing::trace!("[LOGTEST][rust] trace via tracing::trace!");
        tracing::debug!("[LOGTEST][rust] debug via tracing::debug!");
        tracing::info!("[LOGTEST][rust] info via tracing::info!");
        tracing::warn!("[LOGTEST][rust] warn via tracing::warn! (expect Sentry)");
        tracing::error!("[LOGTEST][rust] error via tracing::error! (expect Sentry)");
        println!("[LOGTEST][rust] stdout via println! (iOS: fd capture)");
        eprintln!("[LOGTEST][rust] stderr via eprintln! (iOS: fd capture)");
    }

    #[func]
    fn is_mobile(&self) -> bool {
        self.is_mobile
    }

    #[func]
    fn is_telemetry_disabled() -> bool {
        cfg!(feature = "disable_telemetry")
    }

    #[func]
    fn is_android(&self) -> bool {
        self.is_android
    }

    #[func]
    fn is_android_or_emulating(&self) -> bool {
        self.is_android || self.cli.bind().emulate_android
    }

    #[func]
    fn is_ios(&self) -> bool {
        self.is_ios
    }

    #[func]
    fn is_ios_or_emulating(&self) -> bool {
        self.is_ios || self.cli.bind().emulate_ios
    }

    #[func]
    fn is_virtual_mobile(&self) -> bool {
        self.is_virtual_mobile
    }

    #[func]
    fn _set_is_mobile(&mut self, is_mobile: bool) {
        self.is_mobile = is_mobile;
        self.is_virtual_mobile = is_mobile;
    }

    #[func]
    fn get_selected_avatar(&mut self) -> Option<Gd<DclAvatar>> {
        let id = self.selected_avatar?;
        match Gd::<DclAvatar>::try_from_instance_id(id) {
            Ok(gd) => Some(gd),
            Err(_) => {
                // Avatar node was freed; drop the stale id so we stop trying.
                self.selected_avatar = None;
                None
            }
        }
    }

    #[func]
    pub fn ui_has_focus(&self) -> bool {
        // Check if the explorer UI has focus by calling the GDScript function
        let tree = Engine::singleton().get_main_loop();
        if let Some(tree) = tree {
            if let Ok(tree) = tree.try_cast::<SceneTree>() {
                let root = tree.get_root();
                if let Some(root) = root {
                    // Try to find the explorer node
                    let explorer = root.get_node_or_null("explorer");
                    if let Some(mut explorer) = explorer {
                        // Call ui_has_focus if it exists
                        if explorer.has_method("ui_has_focus") {
                            return explorer.call("ui_has_focus", &[]).to::<bool>();
                        }
                    }
                }
            }
        }
        // Default to true if we can't determine focus state
        true
    }

    #[func]
    pub fn get_version() -> GString {
        env!("GODOT_EXPLORER_VERSION").into()
    }

    /// Clean-semver release string for Sentry (`{major.minor.patch}+{build}`), so
    /// `release.version` / `release.build` filtering, adoption and regression tracking
    /// work. Distinct from `get_version()`, which keeps the human/log-facing full string
    /// (commit hash + `-{env}` suffix). Commit hash and environment reach Sentry via
    /// `dist` and `environment`. Built in build.rs (`GODOT_EXPLORER_SENTRY_RELEASE`).
    #[func]
    pub fn get_sentry_release() -> GString {
        env!("GODOT_EXPLORER_SENTRY_RELEASE").into()
    }

    /// Get version string with environment suffix (e.g., "v1.0.0 - zone")
    /// Hidden when environment is plain "org" (production default).
    #[func]
    pub fn get_version_with_env() -> GString {
        let version = format!("v{}", env!("GODOT_EXPLORER_VERSION"));
        let config = crate::env::get_config();
        let repr = config.to_string_repr();
        if repr == "org" {
            GString::from(&version)
        } else {
            GString::from(&format!("{} - {}", version, repr))
        }
    }

    #[func]
    pub fn is_production() -> bool {
        env!("GODOT_EXPLORER_VERSION").contains("-prod")
    }

    #[func]
    pub fn is_staging() -> bool {
        env!("GODOT_EXPLORER_VERSION").contains("-staging")
    }

    #[func]
    pub fn is_dev() -> bool {
        env!("GODOT_EXPLORER_VERSION").contains("-dev")
    }

    #[func]
    pub fn get_commit_hash() -> GString {
        env!("GODOT_EXPLORER_COMMIT_HASH").into()
    }

    /// Marketing version with the build number but no commit hash or environment, e.g.
    /// `1.14.0.1844` (everything before the first `-` of `GODOT_EXPLORER_VERSION`). Locally,
    /// with no `DCL_BUILD_NUMBER`, it's just `{major.minor.patch}`. Used in production.
    #[func]
    pub fn get_short_version() -> GString {
        let full = env!("GODOT_EXPLORER_VERSION");
        GString::from(full.split('-').next().unwrap_or(full))
    }

    /// Full version with build number, commit hash and environment, e.g.
    /// `1.14.0.1844-6cefb54-staging`. The `-debug` build-mode marker is dropped so the shape is
    /// always `{version}.{build}-{hash}-{env}`. Used outside production for diagnostics.
    #[func]
    pub fn get_full_version() -> GString {
        GString::from(
            env!("GODOT_EXPLORER_VERSION")
                .replace("-debug", "")
                .as_str(),
        )
    }

    #[func]
    pub fn get_commit_message() -> GString {
        env!("GODOT_EXPLORER_COMMIT_MESSAGE").into()
    }

    #[func]
    pub fn get_branch_name() -> GString {
        env!("GODOT_EXPLORER_BRANCH_NAME").into()
    }

    pub fn has_singleton() -> bool {
        let Some(main_loop) = Engine::singleton().get_main_loop() else {
            return false;
        };
        let Some(root) = main_loop.cast::<SceneTree>().get_root() else {
            return false;
        };
        root.has_node("Global")
    }

    pub fn try_singleton() -> Option<Gd<Self>> {
        let res = Engine::singleton()
            .get_main_loop()?
            .cast::<SceneTree>()
            .get_root()?
            .get_node_or_null("Global")?
            .try_cast::<Self>();
        res.ok()
    }

    pub fn singleton() -> Gd<Self> {
        Self::try_singleton().expect("Failed to get global singleton!")
    }

    pub fn get_network_inspector_sender() -> Option<NetworkInspectorSender> {
        Some(
            Self::try_singleton()?
                .bind()
                .network_inspector
                .bind()
                .get_sender(),
        )
    }

    /// Reset all input modifiers to false (no modification)
    pub fn reset_input_modifiers(&mut self) {
        self.input_modifier_disable_all = false;
        self.input_modifier_disable_walk = false;
        self.input_modifier_disable_jog = false;
        self.input_modifier_disable_run = false;
        self.input_modifier_disable_jump = false;
        self.input_modifier_disable_emote = false;
        self.input_modifier_disable_double_jump = false;
        self.input_modifier_disable_gliding = false;
    }

    /// Reset on-screen touch controls to defaults (joystick + full gamepad shown)
    pub fn reset_touch_controls(&mut self) {
        self.touch_controls_active = false;
        self.touch_controls_hide_joystick = false;
        self.touch_controls_hide_crosshair = false;
        self.touch_controls_main_action = GString::new();
        self.touch_controls_inputs = VarArray::new();
    }

    /// Reset SDK skybox time to inactive state
    pub fn reset_skybox_time(&mut self) {
        self.sdk_skybox_time_active = false;
        self.sdk_skybox_fixed_time = 0;
        self.sdk_skybox_transition_forward = true;
    }

    /// Drop the scene skybox overrides so the next scene re-publishes its own.
    ///
    /// Returns whether anything was active, so the caller only notifies Godot when
    /// there is an override to tear down.
    pub fn reset_skybox(&mut self) -> bool {
        let was_active = self.sdk_skybox_active || !self.sdk_skybox_config.is_empty();
        self.sdk_skybox_active = false;
        self.sdk_skybox_config = GString::new();
        self.sdk_skybox_scene_id = -1;
        was_active
    }

    /// Check if walk input is disabled (either by disable_all or disable_walk)
    #[func]
    pub fn is_walk_disabled(&self) -> bool {
        self.input_modifier_disable_all || self.input_modifier_disable_walk
    }

    /// Check if jog input is disabled (either by disable_all or disable_jog)
    #[func]
    pub fn is_jog_disabled(&self) -> bool {
        self.input_modifier_disable_all || self.input_modifier_disable_jog
    }

    /// Check if run input is disabled (either by disable_all or disable_run)
    #[func]
    pub fn is_run_disabled(&self) -> bool {
        self.input_modifier_disable_all || self.input_modifier_disable_run
    }

    /// Check if jump input is disabled (either by disable_all or disable_jump)
    #[func]
    pub fn is_jump_disabled(&self) -> bool {
        self.input_modifier_disable_all || self.input_modifier_disable_jump
    }

    /// Check if emote input is disabled (either by disable_all or disable_emote)
    #[func]
    pub fn is_emote_disabled(&self) -> bool {
        self.input_modifier_disable_all || self.input_modifier_disable_emote
    }

    /// Check if double-jump is disabled in the current scene. A blanket
    /// disable_jump or disable_all also suppresses double-jump, since the
    /// trigger (jump input) itself is unavailable.
    #[func]
    pub fn is_double_jump_disabled(&self) -> bool {
        self.input_modifier_disable_all
            || self.input_modifier_disable_jump
            || self.input_modifier_disable_double_jump
    }

    /// Check if glide is disabled in the current scene. A blanket disable_jump
    /// or disable_all also suppresses glide, since opening the glider is a
    /// jump-press gesture.
    #[func]
    pub fn is_glide_disabled(&self) -> bool {
        self.input_modifier_disable_all
            || self.input_modifier_disable_jump
            || self.input_modifier_disable_gliding
    }

    /// Check if all movement input is disabled
    #[func]
    pub fn is_all_input_disabled(&self) -> bool {
        self.input_modifier_disable_all
    }

    /// Set the Decentraland environment for URL transformation.
    /// Supports per-group overrides: "zone", "auth::zone,org", "auth::zone,comms::today,org"
    #[func]
    pub fn set_dcl_environment(env: GString) {
        if let Some(config) = crate::env::DclEnvConfig::parse(&env.to_string()) {
            crate::env::set_environment_config(config);
        } else {
            tracing::warn!("Invalid environment value: {}", env);
        }
    }

    /// Get the current Decentraland environment string.
    /// Returns the full config string if overrides are present, otherwise just the suffix.
    #[func]
    pub fn get_dcl_environment() -> GString {
        GString::from(&crate::env::get_config().to_string_repr())
    }

    /// Select the gateway deployment whose services `DclUrls` resolves against,
    /// e.g. "https://dcl.dev". Origins outside `env::allowed_gateway` are ignored.
    #[func]
    pub fn set_dcl_gateway(gateway: GString) {
        match crate::env::allowed_gateway(&gateway.to_string()) {
            Some(origin) => crate::env::set_gateway(origin),
            None => tracing::warn!("Gateway not in the allow-list, ignored: {}", gateway),
        }
    }

    /// The selected gateway origin, or empty when the services resolve by environment.
    #[func]
    pub fn get_dcl_gateway() -> GString {
        GString::from(&crate::env::gateway().unwrap_or_default())
    }

    /// Change the Rust log filter at runtime.
    /// Accepts any valid tracing EnvFilter string.
    /// Examples: "debug", "info", "warn", "dclgodot::comms=debug,warn"
    #[func]
    pub fn set_rust_log_filter(filter: GString) {
        match crate::tools::godot_logger::set_log_filter(&filter.to_string()) {
            Ok(()) => godot_print!("Rust log filter updated to: {}", filter),
            Err(e) => tracing::error!("Failed to update Rust log filter: {}", e),
        }
    }

    #[func]
    pub fn notify_joypad_input() {
        DclGlobal::singleton().bind_mut().joypad_input_active_until =
            Some(std::time::Instant::now() + JOYPAD_INPUT_WINDOW);
    }

    /// True while the window opened by the last joypad activity is open.
    pub fn joypad_input_active(&self) -> bool {
        self.joypad_input_active_until
            .is_some_and(|t| t > std::time::Instant::now())
    }

    /// Locale forwarded to SDK7 scenes (`getExplorerInformation`, `localeChanged`).
    /// Callers pass the resolved app locale (`LocaleSettings.resolve_locale()`), never the OS one.
    #[func]
    pub fn set_scene_locale(locale: GString) {
        crate::godot_classes::dcl_scene_locale::set_scene_locale(&locale.to_string());
    }

    /// Per-profile particle budgets, applied on graphic profile change.
    /// scene_budget: max live particles summed over a scene's emitters (0 = off).
    /// emitter_cap: hard cap per emitter. use_cpu: create CPUParticles3D emitters.
    #[func]
    pub fn set_particle_profile_budgets(scene_budget: i32, emitter_cap: i32, use_cpu: bool) {
        crate::scene_runner::components::particle_system::set_particle_profile_budgets(
            scene_budget,
            emitter_cap,
            use_cpu,
        );
    }

    /// Current particle budgets as [scene_budget, emitter_cap, use_cpu].
    /// Exists for the graphic-profile tests (asserts the GDScript mapping).
    #[func]
    pub fn get_particle_profile_budgets() -> VarArray {
        let (budget, cap, use_cpu) =
            crate::scene_runner::components::particle_system::get_particle_profile_budgets();
        varray![budget, cap, use_cpu]
    }
}
