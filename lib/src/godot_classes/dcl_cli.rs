use godot::classes::{Engine, Node, Os, SceneTree};
use godot::obj::Singleton;
use godot::prelude::*;
use std::collections::HashMap;

#[derive(Debug, Clone)]
struct ArgDefinition {
    name: String,
    description: String,
    arg_type: ArgType,
    category: String,
}

#[derive(Debug, Clone)]
enum ArgType {
    Flag,
    Value(String), // placeholder for expected value
}

#[derive(GodotClass)]
#[class(base=Node)]
pub struct DclCli {
    _base: Base<Node>,

    // Cached parsed arguments
    args: PackedStringArray,
    args_map: HashMap<String, Option<String>>,

    // Argument definitions for help system
    arg_definitions: Vec<ArgDefinition>,

    // Common flags
    #[var(get)]
    pub force_mobile: bool,
    #[var(get)]
    pub skip_lobby: bool,
    #[var(get)]
    pub skip_lobby_to_menu: bool,
    #[var(get)]
    pub guest_profile: bool,
    #[var(get)]
    pub preview_mode: bool,
    #[var(get)]
    pub scene_test_mode: bool,
    #[var(get)]
    pub scene_renderer_mode: bool,
    #[var(get)]
    pub avatar_renderer_mode: bool,
    #[var(get)]
    pub asset_renderer_mode: bool,
    #[var(get)]
    pub client_test_mode: bool,
    #[var(get)]
    pub test_runner: bool,
    #[var(get)]
    pub clear_cache_startup: bool,
    #[var(get)]
    pub raycast_debugger: bool,
    #[var(get)]
    pub network_debugger: bool,
    #[var(get)]
    pub spawn_avatars: bool,
    #[var(get)]
    pub debug_minimap: bool,
    #[var(get)]
    pub debug_panel: bool,
    #[var(get)]
    pub use_test_input: bool,
    #[var(get)]
    pub test_camera_tune: bool,
    #[var(get)]
    pub measure_perf: bool,
    #[var(get)]
    pub dcl_benchmark: bool,
    #[var(get)]
    pub benchmark_report: bool,
    #[var(get)]
    pub fixed_skybox_time: bool,
    #[var(get)]
    pub developer_mode: bool,
    #[var(get)]
    pub help_requested: bool,
    #[var(get)]
    pub only_optimized: bool,
    #[var(get)]
    pub only_no_optimized: bool,
    #[var(get)]
    pub only_no_optimized_scene_emotes: bool,
    #[var(get)]
    pub emote_test_mode: bool,
    #[var(get)]
    pub stress_test: bool,
    #[var(get)]
    pub emulate_ios: bool,
    #[var(get)]
    pub emulate_android: bool,
    #[var(get)]
    pub landscape: bool,
    #[var(get)]
    pub asset_server: bool,
    #[var(get)]
    pub scene_inspector: GString,
    #[var(get)]
    pub scene_inspector_file: bool,
    #[var(get)]
    pub test_logging: bool,
    #[var(get)]
    pub low_spec_warning: bool,
    #[var(get)]
    pub end_of_device_support_warning: bool,
    #[var(get)]
    pub below_minspec_warning: bool,
    #[var(get)]
    pub fi_benchmark_size: i32,
    #[var(get)]
    pub avatar_impostor_benchmark: bool,
    #[var(get)]
    pub gp_benchmark: bool,
    // Bench substrate flag. When true, skip first-launch HardwareBenchmark
    // and skip DynamicGraphicsManager init. Auto-set by deeplink param
    // `gp-benchmark=true` (see deep_link_router.gd) so callers don't have to
    // pass both. Avoids contaminating profile/measurement state with the
    // startup overhead and viewport_set_measure_render_time toggles those
    // subsystems do.
    #[var]
    pub bench_mode: bool,

    // V8 inspector target. When non-empty AND the build has the
    // `enable_inspector` feature, the SDK7 scene whose title matches
    // attaches a Chrome DevTools-compatible inspector on 127.0.0.1:9222.
    // Title-match (instead of hash id) so it works from deeplinks without
    // having to discover the scene id beforehand.
    #[var]
    pub inspect_scene_title: GString,

    // Override the default optimized-content base URL. When set, runtime
    // fetches `<base_url>/<hash>-mobile.zip` instead of the hardcoded
    // production endpoint. Empty = use default
    // (the bucket folder picked by `ContentProvider::set_optimized_assets_version`).
    //
    // Custom setter mirrors the value into a thread-safe static
    // (`OPTIMIZED_URL_OVERRIDE` in content_provider.rs) because tokio
    // workers can't reach `DclGlobal::try_singleton()` — Godot's singleton
    // registry is main-thread-only.
    #[var(get, set = set_optimized_content_base_url)]
    pub optimized_content_base_url: GString,

    // Diagnostic: skip every GltfContainer instantiation. Drains the dirty
    // set in `update_gltf_container` so the bench can measure the rendering
    // floor without any scene meshes loaded. Pure perf-debug knob.
    #[var]
    pub skip_gltf_load: bool,

    // Diagnostic: force every WorldEnvironment to BG_COLOR (no sky shader,
    // no procedural sky). Combined with `skip-gltf` measures the renderer
    // floor without sky fragment cost.
    #[var]
    pub kill_sky: bool,

    // Arguments with values
    #[var(get)]
    pub asset_server_port: i32,
    #[var(get)]
    pub realm: GString,
    #[var(get)]
    pub location: GString,
    #[var(get)]
    pub scene_input_file: GString,
    #[var(get)]
    pub avatars_file: GString,
    #[var(get)]
    pub asset_input_file: GString,
    #[var(get)]
    pub snapshot_folder: GString,
    #[var(get)]
    pub fake_deeplink: GString,
    #[var(get)]
    pub dcl_env: GString,
    #[var(get)]
    pub gateway: GString,
    #[var(get)]
    pub fi_benchmark_output: GString,
    #[var(get)]
    pub avatar_impostor_benchmark_output: GString,
    #[var(get)]
    pub saved_profile: GString,
    // Resolved `--dev-intent` / `--dev-intent-file` text: what the agent that launched this
    // client expects the human to test (see docs/dev-intent.md). Empty when neither flag was
    // passed; `--dev-intent-file` wins when both are, and an unreadable file is only a
    // warning — the client always boots. GDScript reads it through Global.cli
    // (dev_intent / get_dev_intent_title() / get_dev_intent_steps()).
    #[var(get)]
    pub dev_intent: GString,
    // Path passed to `--dev-intent-file`, empty otherwise. Echoed on stdout as the source of
    // the intent so a log says where the text came from, not only what it said.
    #[var(get)]
    pub dev_intent_file: GString,

    // Pulse is required in normal sessions. Explicit opt-in also enables local previews.
    #[var(get)]
    pub pulse: bool,
    #[var(get)]
    pub pulse_explicit: bool,
    #[var(get)]
    pub pulse_server: GString,
    // Realm announced on the Pulse handshake, overriding the derived one. Empty = derive it
    // (see CommunicationManager::pulse_realm_name).
    #[var(get)]
    pub pulse_realm: GString,
    // Developer override; LiveKit avatar duplication defaults off.
    #[var(get)]
    pub livekit_movement: bool,
    #[var(get)]
    pub no_livekit_movement: bool,
    // Pulse-only mode: no LiveKit-backed rooms at all (no chat/voice/scene messages).
    // Dev/testing switch; deeplink `livekit=false` is the runtime equivalent.
    #[var(get)]
    pub no_livekit: bool,

    // Parsed halves of `dev_intent` (`get_dev_intent_title`/`get_dev_intent_steps`).
    dev_intent_title: String,
    dev_intent_steps: Vec<String>,
}

/// Parsed `--dev-intent` payload: the title the agent wrote plus the steps the human is
/// expected to tick off while testing.
#[derive(Debug, Default, PartialEq, Eq)]
struct DevIntent {
    title: String,
    steps: Vec<String>,
}

impl DevIntent {
    /// One-line form: `Title | step 1 | step 2`. Without a `|` the whole text is the title.
    fn from_inline(text: &str) -> Self {
        let mut fields = text.split('|').map(str::trim).filter(|f| !f.is_empty());
        let Some(title) = fields.next() else {
            return Self::default();
        };
        Self {
            title: title.to_string(),
            steps: fields.map(str::to_string).collect(),
        }
    }

    /// File form: the first non-empty line is the title and every line starting with `- ` is a
    /// step, matching what docs/dev-intent.md and `--dcl-help` document. Other lines are
    /// ignored, so prose can sit next to the checklist — and a `---` rule or a `-word` line
    /// stays prose instead of becoming a step.
    fn from_file_contents(contents: &str) -> Self {
        let mut intent = Self::default();
        for line in contents.lines().map(str::trim) {
            if line.is_empty() {
                continue;
            }
            if let Some(step) = line.strip_prefix("- ") {
                let step = step.trim();
                if !step.is_empty() {
                    intent.steps.push(step.to_string());
                }
            } else if intent.title.is_empty() {
                intent.title = line.to_string();
            }
        }
        intent
    }
}

/// Resolve the dev-intent flags into (resolved text, file path, parsed halves).
/// `--dev-intent-file` wins over `--dev-intent`; an unreadable file only warns, because the
/// client is about to be handed to a human and must not abort over a bad intent file.
fn resolve_dev_intent(args_map: &HashMap<String, Option<String>>) -> (String, String, DevIntent) {
    let file = args_map
        .get("--dev-intent-file")
        .and_then(|v| v.as_ref())
        .cloned()
        .unwrap_or_default();
    let text = if file.is_empty() {
        args_map
            .get("--dev-intent")
            .and_then(|v| v.as_ref())
            .cloned()
            .unwrap_or_default()
    } else {
        std::fs::read_to_string(&file).unwrap_or_else(|e| {
            godot_warn!("[DEV-INTENT] cannot read --dev-intent-file {file}: {e}");
            String::new()
        })
    };
    let text = text.trim().to_string();
    let intent = if file.is_empty() {
        DevIntent::from_inline(&text)
    } else {
        DevIntent::from_file_contents(&text)
    };
    (text, file, intent)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(pairs: &[(&str, &str)]) -> HashMap<String, Option<String>> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), Some(v.to_string())))
            .collect()
    }

    #[test]
    fn no_flag_means_no_intent() {
        let (text, file, intent) = resolve_dev_intent(&HashMap::new());
        assert!(text.is_empty());
        assert!(file.is_empty());
        assert_eq!(intent, DevIntent::default());
    }

    #[test]
    fn inline_flag_splits_title_from_steps() {
        let (text, _, intent) = resolve_dev_intent(&args(&[("--dev-intent", "A | b | c")]));
        assert_eq!(text, "A | b | c");
        assert_eq!(intent.title, "A");
        assert_eq!(intent.steps, vec!["b", "c"]);
    }

    #[test]
    fn inline_flag_without_pipes_is_all_title() {
        let (_, _, intent) = resolve_dev_intent(&args(&[("--dev-intent", "only a title")]));
        assert_eq!(intent.title, "only a title");
        assert!(intent.steps.is_empty());
    }

    #[test]
    fn file_flag_reads_title_and_dash_lines() {
        let path = std::env::temp_dir().join("dcl_dev_intent_test.txt");
        std::fs::write(
            &path,
            "Head IK check\nprose to ignore\n- Look at the floor\n\n- Neck follows\n",
        )
        .unwrap();
        let (text, file, intent) =
            resolve_dev_intent(&args(&[("--dev-intent-file", path.to_str().unwrap())]));
        std::fs::remove_file(&path).unwrap();

        assert_eq!(
            text,
            "Head IK check\nprose to ignore\n- Look at the floor\n\n- Neck follows"
        );
        assert_eq!(file, path.to_str().unwrap());
        assert_eq!(intent.title, "Head IK check");
        assert_eq!(intent.steps, vec!["Look at the floor", "Neck follows"]);
    }

    #[test]
    fn missing_intent_file_is_empty_not_panic() {
        let (text, file, intent) = resolve_dev_intent(&args(&[(
            "--dev-intent-file",
            "/nonexistent/dcl-dev-intent.txt",
        )]));
        assert!(text.is_empty());
        assert_eq!(file, "/nonexistent/dcl-dev-intent.txt");
        assert_eq!(intent, DevIntent::default());
    }

    #[test]
    fn bare_dash_lines_are_prose_not_steps() {
        let intent =
            DevIntent::from_file_contents("Head IK check\n---\n-dashword is prose\n- real step\n");

        assert_eq!(intent.title, "Head IK check");
        assert_eq!(intent.steps, vec!["real step"]);
    }

    #[test]
    fn file_flag_wins_over_inline_flag() {
        let path = std::env::temp_dir().join("dcl_dev_intent_wins.txt");
        std::fs::write(&path, "From file\n- step\n").unwrap();
        let (_, _, intent) = resolve_dev_intent(&args(&[
            ("--dev-intent", "From flag | nope"),
            ("--dev-intent-file", path.to_str().unwrap()),
        ]));
        std::fs::remove_file(&path).unwrap();

        assert_eq!(intent.title, "From file");
        assert_eq!(intent.steps, vec!["step"]);
    }
}

impl DclCli {
    fn register_arguments() -> Vec<ArgDefinition> {
        vec![
            // General
            ArgDefinition {
                name: "--dcl-help".to_string(),
                description: "Show this help message and exit".to_string(),
                arg_type: ArgType::Flag,
                category: "General".to_string(),
            },
            ArgDefinition {
                name: "--dev".to_string(),
                description: "Enable developer mode with additional debugging features".to_string(),
                arg_type: ArgType::Flag,
                category: "General".to_string(),
            },
            // UI/Display
            ArgDefinition {
                name: "--force-mobile".to_string(),
                description: "Force mobile UI mode on desktop platforms".to_string(),
                arg_type: ArgType::Flag,
                category: "UI/Display".to_string(),
            },
            ArgDefinition {
                name: "--skip-lobby".to_string(),
                description: "Skip the lobby screen and go directly to the explorer".to_string(),
                arg_type: ArgType::Flag,
                category: "UI/Display".to_string(),
            },
            ArgDefinition {
                name: "--skip-lobby-to-menu".to_string(),
                description: "Skip the lobby screen and go directly to the menu/discover screen"
                    .to_string(),
                arg_type: ArgType::Flag,
                category: "UI/Display".to_string(),
            },
            ArgDefinition {
                name: "--emulate-ios".to_string(),
                description: "Emulate iOS safe area margins (iPhone 14 Pro style notch)"
                    .to_string(),
                arg_type: ArgType::Flag,
                category: "UI/Display".to_string(),
            },
            ArgDefinition {
                name: "--emulate-android".to_string(),
                description: "Emulate Android safe area margins (status bar + gesture nav)"
                    .to_string(),
                arg_type: ArgType::Flag,
                category: "UI/Display".to_string(),
            },
            ArgDefinition {
                name: "--landscape".to_string(),
                description:
                    "Start in landscape orientation (used with --emulate-ios/--emulate-android)"
                        .to_string(),
                arg_type: ArgType::Flag,
                category: "UI/Display".to_string(),
            },
            // Authentication
            ArgDefinition {
                name: "--guest-profile".to_string(),
                description: "Use a guest profile without authentication".to_string(),
                arg_type: ArgType::Flag,
                category: "Authentication".to_string(),
            },
            // World/Scene
            ArgDefinition {
                name: "--realm".to_string(),
                description: "Specify the realm URL to connect to".to_string(),
                arg_type: ArgType::Value("<URL>".to_string()),
                category: "World/Scene".to_string(),
            },
            ArgDefinition {
                name: "--location".to_string(),
                description: "Starting location in the world (format: x,y)".to_string(),
                arg_type: ArgType::Value("<x,y>".to_string()),
                category: "World/Scene".to_string(),
            },
            ArgDefinition {
                name: "--preview".to_string(),
                description: "Enable preview mode for scene development".to_string(),
                arg_type: ArgType::Flag,
                category: "World/Scene".to_string(),
            },
            ArgDefinition {
                name: "--spawn-avatars".to_string(),
                description: "Spawn test avatars in the scene".to_string(),
                arg_type: ArgType::Flag,
                category: "World/Scene".to_string(),
            },
            // Testing/Development
            ArgDefinition {
                name: "--scene-test".to_string(),
                description: "Run in scene test mode with specified scenes".to_string(),
                arg_type: ArgType::Value("[[x,y],...]".to_string()),
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--client-test".to_string(),
                description: "Run client visual tests (avatar outline tests)".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--scene-renderer".to_string(),
                description: "Run in scene renderer mode".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--scene-input-file".to_string(),
                description: "Path to scene input file for renderer".to_string(),
                arg_type: ArgType::Value("<file>".to_string()),
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--avatar-renderer".to_string(),
                description: "Run in avatar renderer mode".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--emote-test".to_string(),
                description: "Run emote batch test (cycles through all emotes then exits)"
                    .to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--avatars".to_string(),
                description: "Path to avatars input file for renderer".to_string(),
                arg_type: ArgType::Value("<file>".to_string()),
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--asset-renderer".to_string(),
                description: "Run in asset renderer mode (wearable/emote stills)".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--asset-input-file".to_string(),
                description: "Path to asset input file for the asset renderer".to_string(),
                arg_type: ArgType::Value("<file>".to_string()),
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--test-runner".to_string(),
                description: "Run Godot integration tests".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--use-test-input".to_string(),
                description: "Use test input files for scene/avatar renderers".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--test-camera-tune".to_string(),
                description: "Enable camera tuning mode for scene renderer".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--snapshot-folder".to_string(),
                description: "Folder path for storing test snapshots".to_string(),
                arg_type: ArgType::Value("<folder>".to_string()),
                category: "Testing".to_string(),
            },
            // Debugging
            ArgDefinition {
                name: "--raycast-debugger".to_string(),
                description: "Enable visual raycast debugging".to_string(),
                arg_type: ArgType::Flag,
                category: "Debugging".to_string(),
            },
            ArgDefinition {
                name: "--network-debugger".to_string(),
                description: "Enable network inspector window".to_string(),
                arg_type: ArgType::Flag,
                category: "Debugging".to_string(),
            },
            ArgDefinition {
                name: "--debug-minimap".to_string(),
                description: "Enable debug minimap overlay".to_string(),
                arg_type: ArgType::Flag,
                category: "Debugging".to_string(),
            },
            ArgDefinition {
                name: "--debug-panel".to_string(),
                description: "Show the debug panel UI".to_string(),
                arg_type: ArgType::Flag,
                category: "Debugging".to_string(),
            },
            ArgDefinition {
                name: "--dev-intent".to_string(),
                description: "What the agent that launched this client expects the human to \
                              test: 'Title | step 1 | step 2'. Shown as an in-game card"
                    .to_string(),
                arg_type: ArgType::Value("<text>".to_string()),
                category: "Debugging".to_string(),
            },
            ArgDefinition {
                name: "--dev-intent-file".to_string(),
                description: "Read the dev intent from a UTF-8 file (first line is the title, \
                              '- ' lines are the steps). Wins over --dev-intent"
                    .to_string(),
                arg_type: ArgType::Value("<path>".to_string()),
                category: "Debugging".to_string(),
            },
            // Performance
            ArgDefinition {
                name: "--measure-perf".to_string(),
                description: "Enable performance measurement and logging".to_string(),
                arg_type: ArgType::Flag,
                category: "Performance".to_string(),
            },
            ArgDefinition {
                name: "--dcl-benchmark".to_string(),
                description: "Run automated benchmark tests".to_string(),
                arg_type: ArgType::Flag,
                category: "Performance".to_string(),
            },
            ArgDefinition {
                name: "--benchmark-report".to_string(),
                description: "Run benchmarks and generate markdown reports".to_string(),
                arg_type: ArgType::Flag,
                category: "Performance".to_string(),
            },
            // Maintenance
            ArgDefinition {
                name: "--clear-cache-startup".to_string(),
                description: "Clear the cache on startup".to_string(),
                arg_type: ArgType::Flag,
                category: "Maintenance".to_string(),
            },
            // Asset Loading
            ArgDefinition {
                name: "--only-optimized".to_string(),
                description: "Only load optimized assets (skip scenes without optimized assets)"
                    .to_string(),
                arg_type: ArgType::Flag,
                category: "Asset Loading".to_string(),
            },
            ArgDefinition {
                name: "--only-no-optimized".to_string(),
                description: "Only load non-optimized assets (ignore optimized assets)".to_string(),
                arg_type: ArgType::Flag,
                category: "Asset Loading".to_string(),
            },
            // TODO: Remove after asset-server re-processes scene emotes correctly
            ArgDefinition {
                name: "--use-optimized-scene-emotes".to_string(),
                description: "Use optimized scene emotes (disabled by default due to asset issues)"
                    .to_string(),
                arg_type: ArgType::Flag,
                category: "Asset Loading".to_string(),
            },
            // Deep Link
            ArgDefinition {
                name: "--fake-deeplink".to_string(),
                description: "Simulate a deep link URL (e.g., decentraland:///?location=52,-52)"
                    .to_string(),
                arg_type: ArgType::Value("<URL>".to_string()),
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--stress-test".to_string(),
                description:
                    "Run stress test with rapid teleportation to test scene loading/unloading"
                        .to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            // Asset Server
            ArgDefinition {
                name: "--asset-server".to_string(),
                description: "Start the asset optimization server instead of the normal client"
                    .to_string(),
                arg_type: ArgType::Flag,
                category: "Server".to_string(),
            },
            ArgDefinition {
                name: "--asset-server-port".to_string(),
                description: "Port for asset optimization server (default: 8080)".to_string(),
                arg_type: ArgType::Value("<port>".to_string()),
                category: "Server".to_string(),
            },
            // Floating Islands Benchmark
            ArgDefinition {
                name: "--fi-benchmark-size".to_string(),
                description: "Number of parcels to generate for floating islands benchmark"
                    .to_string(),
                arg_type: ArgType::Value("<N>".to_string()),
                category: "Performance".to_string(),
            },
            ArgDefinition {
                name: "--fi-benchmark-output".to_string(),
                description: "Output file path for benchmark results (JSON)".to_string(),
                arg_type: ArgType::Value("<file>".to_string()),
                category: "Performance".to_string(),
            },
            ArgDefinition {
                name: "--avatar-impostor-benchmark".to_string(),
                description: "Launch the avatar impostor benchmark scene at startup, run both phases, write results, and quit"
                    .to_string(),
                arg_type: ArgType::Flag,
                category: "Performance".to_string(),
            },
            ArgDefinition {
                name: "--avatar-impostor-benchmark-output".to_string(),
                description: "Output file path for avatar impostor benchmark results (text)"
                    .to_string(),
                arg_type: ArgType::Value("<file>".to_string()),
                category: "Performance".to_string(),
            },
            // Genesis Plaza Benchmark (issue #1862). Trigger only — all knobs
            // (toggles, durations, output path, tag) live in
            // godot/bench/genesis_plaza.config.json so the CLI doesn't bloat.
            ArgDefinition {
                name: "--gp-benchmark".to_string(),
                description: "Run Genesis Plaza profiling benchmark (config in godot/bench/genesis_plaza.config.json)".to_string(),
                arg_type: ArgType::Flag,
                category: "Performance".to_string(),
            },
            ArgDefinition {
                name: "--bench-mode".to_string(),
                description: "Skip first-launch HardwareBenchmark and DynamicGraphicsManager init. Auto-enabled when --gp-benchmark / gp-benchmark=true deeplink is set. Default OFF".to_string(),
                arg_type: ArgType::Flag,
                category: "Performance".to_string(),
            },
            ArgDefinition {
                name: "--optimized-content-base-url".to_string(),
                description: "Override the default optimized-content base URL (default: https://optimized-assets.dclregenesislabs.xyz/v6). Also accepted as deeplink param.".to_string(),
                arg_type: ArgType::Value("<url>".to_string()),
                category: "Performance".to_string(),
            },
            ArgDefinition {
                name: "--skip-gltf".to_string(),
                description: "Diagnostic: skip every GltfContainer instantiation so the renderer floor (sky+UI+avatar) can be measured. Default OFF".to_string(),
                arg_type: ArgType::Flag,
                category: "Debugging".to_string(),
            },
            ArgDefinition {
                name: "--kill-sky".to_string(),
                description: "Diagnostic: force WorldEnvironment background_mode=COLOR everywhere — no sky shader, no procedural sky. Default OFF".to_string(),
                arg_type: ArgType::Flag,
                category: "Debugging".to_string(),
            },
            ArgDefinition {
                name: "--inspect-scene-title".to_string(),
                description: "Attach the V8 inspector (port 9222) to the SDK7 scene whose title matches. Requires `--features enable_inspector`. Empty string = no scene gets inspector (default)".to_string(),
                arg_type: ArgType::Value("<title>".to_string()),
                category: "Debugging".to_string(),
            },
            // Authentication
            ArgDefinition {
                name: "--saved-profile".to_string(),
                description: "Use a numbered profile slot for identity storage (e.g., 2 uses account_2/guest_profile_2)".to_string(),
                arg_type: ArgType::Value("<number>".to_string()),
                category: "Authentication".to_string(),
            },
            ArgDefinition {
                name: "--scene-inspector".to_string(),
                description: "Enable the Scene Inspector. 'true' = use the preview WebSocket channel, or 'ws://host:port' for a custom WebSocket target. Also passable via deeplink (?scene-inspector=true)".to_string(),
                arg_type: ArgType::Value("<target>".to_string()),
                category: "Debugging".to_string(),
            },
            ArgDefinition {
                name: "--scene-inspector-file".to_string(),
                description: "Write Scene Inspector entries to JSONL files on disk (user://scene_inspector/)".to_string(),
                arg_type: ArgType::Flag,
                category: "Debugging".to_string(),
            },
            ArgDefinition {
                name: "--test-logging".to_string(),
                description: "Run the logging self-test on startup: every component logs at all levels and every form in its stack (Rust/GDScript/Swift/ObjC/Kotlin), to verify the unified channel + Sentry pipeline. Also via deeplink (?test-logging=true)".to_string(),
                arg_type: ArgType::Flag,
                category: "Debugging".to_string(),
            },
            // Logging
            ArgDefinition {
                name: "--rust-log".to_string(),
                description: "Set Rust log filter (e.g., debug, info, warn, dclgodot::comms=debug,info). Works via deeplink on all platforms".to_string(),
                arg_type: ArgType::Value("<filter>".to_string()),
                category: "Debugging".to_string(),
            },
            // Environment
            ArgDefinition {
                name: "--dclenv".to_string(),
                description: "Set the Decentraland environment (org, zone, today). Accepts the same grammar as the dclenv deeplink param, e.g. \"zone\" or \"auth::zone,org\". Wins over a deeplink-supplied value when both are present.".to_string(),
                arg_type: ArgType::Value("<env>".to_string()),
                category: "Environment".to_string(),
            },
            ArgDefinition {
                name: "--gateway".to_string(),
                description: "Resolve every service the gateway deployment serves against its origin instead of the environment. Only allow-listed origins are accepted, e.g. \"https://dcl.dev\". Wins over a deeplink-supplied value when both are present.".to_string(),
                arg_type: ArgType::Value("<url>".to_string()),
                category: "Environment".to_string(),
            },
            ArgDefinition {
                name: "--social-api-url".to_string(),
                description: "Use another social service HTTP API, e.g. http://192.168.1.10:3101 for a social-service running on a laptop in the same network".to_string(),
                arg_type: ArgType::Value("<url>".to_string()),
                category: "Environment".to_string(),
            },
            ArgDefinition {
                name: "--social-stream-url".to_string(),
                description: "Use another social service real-time stream, e.g. ws://192.168.1.10:8085/v1/stream".to_string(),
                arg_type: ArgType::Value("<url>".to_string()),
                category: "Environment".to_string(),
            },
            ArgDefinition {
                name: "--no-pipe-logging".to_string(),
                description: "Disable piping Rust logs to Godot console (use platform default: stdout/logcat/oslog)".to_string(),
                arg_type: ArgType::Flag,
                category: "Debugging".to_string(),
            },
            ArgDefinition {
                name: "--low-spec-warning".to_string(),
                description: "Simulate low-spec iPhone warnings (for testing on desktop)".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--async-shaders".to_string(),
                description: "Enable non-blocking shader/pipeline compilation (Android/iOS) even when the server feature flag is absent or off".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--no-async-shaders".to_string(),
                description: "Keep shader/pipeline compilation blocking for this run, whatever the server feature flag says".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--force-backface-culling".to_string(),
                description: "Cull the back faces of scene glTF materials (inverted-hull outlines) even when the server feature flag is absent or off".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--no-force-backface-culling".to_string(),
                description: "Keep the authored cull mode of scene glTF materials for this run, whatever the server feature flag says".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--avatar-movement".to_string(),
                description: "Let scenes drive the player with AvatarMovement even when the server feature flag is absent or off".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--no-avatar-movement".to_string(),
                description: "Ignore AvatarMovement for this run, whatever the server feature flag says".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--movement-scene".to_string(),
                description: "World or realm URL of the scene that moves the player by default (needs --avatar-movement); \"none\" keeps the native controller".to_string(),
                arg_type: ArgType::Value("<WORLD>".to_string()),
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--ftue-skip-to-discover".to_string(),
                description: "Send a new player with no campaign to Discover instead of the FTUE, even when the server feature flag is absent or off".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            ArgDefinition {
                name: "--no-ftue-skip-to-discover".to_string(),
                description: "Show a new player the FTUE for this run, whatever the server feature flag says".to_string(),
                arg_type: ArgType::Flag,
                category: "Testing".to_string(),
            },
            // Comms
            ArgDefinition {
                name: "--pulse".to_string(),
                description: "Enable Pulse in local previews (already required in normal sessions)".to_string(),
                arg_type: ArgType::Flag,
                category: "Comms".to_string(),
            },
            ArgDefinition {
                name: "--no-pulse".to_string(),
                description: "Developer opt-out: disable Pulse and island multiplayer for this run"
                    .to_string(),
                arg_type: ArgType::Flag,
                category: "Comms".to_string(),
            },
            ArgDefinition {
                name: "--pulse-server".to_string(),
                description: "Pulse server endpoint as host:port (overrides the env default); PULSE_SERVER env var works too".to_string(),
                arg_type: ArgType::Value("<host:port>".to_string()),
                category: "Comms".to_string(),
            },
            ArgDefinition {
                name: "--pulse-realm".to_string(),
                description: "Realm announced on the Pulse handshake, overriding the derived one; sdk-commands passes the Local Scene Development key as --pulse-realm=lsd:<preview scene id>. PULSE_REALM env var works too".to_string(),
                arg_type: ArgType::Value("<realm>".to_string()),
                category: "Comms".to_string(),
            },
            ArgDefinition {
                name: "--livekit-movement".to_string(),
                description: "Developer override: duplicate movement and emotes over LiveKit (default OFF)".to_string(),
                arg_type: ArgType::Flag,
                category: "Comms".to_string(),
            },
            ArgDefinition {
                name: "--no-livekit-movement".to_string(),
                description: "Send movement and emotes only through Pulse (default); no LiveKit fallback".to_string(),
                arg_type: ArgType::Flag,
                category: "Comms".to_string(),
            },
            ArgDefinition {
                name: "--no-livekit".to_string(),
                description: "Pulse-only mode: skip all LiveKit rooms (main/island/scene — no chat, voice or scene messages). Dev/testing".to_string(),
                arg_type: ArgType::Flag,
                category: "Comms".to_string(),
            },
        ]
    }

    fn print_help() {
        println!("Decentraland Godot Explorer");
        println!("============================");
        println!("Usage: godot-explorer [OPTIONS]");
        println!("Note: Use --dcl-help instead of --help (which is reserved by Godot)");
        println!();

        let definitions = Self::register_arguments();
        let mut categories: HashMap<String, Vec<&ArgDefinition>> = HashMap::new();

        // Group by category
        for def in &definitions {
            categories
                .entry(def.category.clone())
                .or_default()
                .push(def);
        }

        // Sort categories for consistent output
        let mut sorted_categories: Vec<_> = categories.keys().collect();
        sorted_categories.sort();

        for category in sorted_categories {
            println!("{}:", category);
            if let Some(args) = categories.get(category) {
                for arg in args {
                    let arg_display = match &arg.arg_type {
                        ArgType::Flag => format!("  {:<30}", arg.name),
                        ArgType::Value(placeholder) => {
                            format!("  {} {:<20}", arg.name, placeholder)
                        }
                    };
                    println!("{} {}", arg_display, arg.description);
                }
            }
            println!();
        }

        println!("Examples:");
        println!("  # Show this help message");
        println!("  godot-explorer --dcl-help");
        println!();
        println!("  # Run with guest profile at specific location");
        println!("  godot-explorer --guest-profile --location 52,-52");
        println!();
        println!("  # Run in preview mode with custom realm");
        println!("  godot-explorer --preview --realm https://my-realm.com");
        println!();
        println!("  # Run scene tests with debugging");
        println!("  godot-explorer --scene-test [[0,0],[1,1]] --raycast-debugger");
        println!();
        println!("  # Simulate a deep link (for testing mobile deep links on desktop)");
        println!("  godot-explorer --fake-deeplink \"decentraland:///?location=52,-52&realm=https://my-realm.com\"");
        println!();
        println!("  # Tell the human what this client was opened for (docs/dev-intent.md)");
        println!(
            "  godot-explorer --dev-intent \"Check head IK | Look at the floor | Neck follows\""
        );
        println!("  godot-explorer --dev-intent-file /tmp/pi-intent.txt");
    }
}

#[godot_api]
impl INode for DclCli {
    fn init(base: Base<Node>) -> Self {
        // Get both cmdline_args and cmdline_user_args (args after --)
        // This ensures we capture arguments regardless of how they're passed
        let cmdline_args = Os::singleton().get_cmdline_args();
        let user_args = Os::singleton().get_cmdline_user_args();

        // Combine both sources of arguments
        let mut combined_args: Vec<GString> = cmdline_args.to_vec();
        for arg in user_args.to_vec() {
            if !combined_args.contains(&arg) {
                combined_args.push(arg);
            }
        }

        let mut args_map = HashMap::new();

        // Parse command line arguments into a map.
        // Supports both `--key value` and `--key=value` forms.
        let args_vec = combined_args;
        let mut i = 0;
        while i < args_vec.len() {
            let arg = args_vec[i].to_string();
            if arg.starts_with("--") {
                if let Some(eq_idx) = arg.find('=') {
                    let key = arg[..eq_idx].to_string();
                    let value = arg[eq_idx + 1..].to_string();
                    args_map.insert(key, Some(value));
                    i += 1;
                } else if i + 1 < args_vec.len() && !args_vec[i + 1].to_string().starts_with("--") {
                    args_map.insert(arg.clone(), Some(args_vec[i + 1].to_string()));
                    i += 2;
                } else {
                    args_map.insert(arg.clone(), None);
                    i += 1;
                }
            } else {
                i += 1;
            }
        }

        // Check for help flag first
        let help_requested = args_map.contains_key("--dcl-help");
        if help_requested {
            Self::print_help();
            // In a real application, you might want to exit here
            // For Godot, we'll let the application handle it
        }

        // Extract common flags
        let force_mobile = args_map.contains_key("--force-mobile");
        let skip_lobby = args_map.contains_key("--skip-lobby");
        let skip_lobby_to_menu = args_map.contains_key("--skip-lobby-to-menu");
        let guest_profile = args_map.contains_key("--guest-profile");
        let preview_mode = args_map.contains_key("--preview");
        let scene_test_mode = args_map.contains_key("--scene-test");
        let scene_renderer_mode = args_map.contains_key("--scene-renderer");
        let avatar_renderer_mode = args_map.contains_key("--avatar-renderer");
        let asset_renderer_mode = args_map.contains_key("--asset-renderer");
        let client_test_mode = args_map.contains_key("--client-test");
        let test_runner = args_map.contains_key("--test-runner");
        let clear_cache_startup = args_map.contains_key("--clear-cache-startup");
        let raycast_debugger = args_map.contains_key("--raycast-debugger");
        let network_debugger = args_map.contains_key("--network-debugger");
        let spawn_avatars = args_map.contains_key("--spawn-avatars");
        let debug_minimap = args_map.contains_key("--debug-minimap");
        let debug_panel = args_map.contains_key("--debug-panel") || preview_mode;
        let (dev_intent_text, dev_intent_file, dev_intent_parsed) = resolve_dev_intent(&args_map);
        let use_test_input = args_map.contains_key("--use-test-input");
        let test_camera_tune = args_map.contains_key("--test-camera-tune");
        let measure_perf = args_map.contains_key("--measure-perf");
        let dcl_benchmark = args_map.contains_key("--dcl-benchmark");
        let benchmark_report = args_map.contains_key("--benchmark-report");
        let developer_mode = args_map.contains_key("--dev");
        let fixed_skybox_time = scene_test_mode || scene_renderer_mode;
        let only_optimized = args_map.contains_key("--only-optimized");
        let only_no_optimized = args_map.contains_key("--only-no-optimized");
        // TODO: Remove this default=true after asset-server re-processes scene emotes correctly.
        // Currently optimized scene emotes have incorrect animation structure.
        let only_no_optimized_scene_emotes = !args_map.contains_key("--use-optimized-scene-emotes");
        let emote_test_mode = args_map.contains_key("--emote-test");
        let stress_test = args_map.contains_key("--stress-test");
        let emulate_ios = args_map.contains_key("--emulate-ios");
        let emulate_android = args_map.contains_key("--emulate-android");
        let landscape = args_map.contains_key("--landscape");
        let asset_server = args_map.contains_key("--asset-server");
        // --scene-inspector accepts an optional value; bare flag means "true"
        let scene_inspector = args_map
            .get("--scene-inspector")
            .map(|v| {
                v.as_ref()
                    .map(GString::from)
                    .unwrap_or_else(|| GString::from("true"))
            })
            .unwrap_or_default();
        let scene_inspector_file = args_map.contains_key("--scene-inspector-file");
        let test_logging = args_map.contains_key("--test-logging");
        let low_spec_warning = args_map.contains_key("--low-spec-warning");
        let end_of_device_support_warning =
            args_map.contains_key("--end-of-device-support-warning");
        let below_minspec_warning = args_map.contains_key("--below-minspec-warning");
        let fi_benchmark_size = args_map
            .get("--fi-benchmark-size")
            .and_then(|v| v.as_ref().map(|s| s.parse::<i32>().unwrap_or(-1)))
            .unwrap_or(-1);
        let avatar_impostor_benchmark = args_map.contains_key("--avatar-impostor-benchmark");
        let gp_benchmark = args_map.contains_key("--gp-benchmark");
        let optimized_content_base_url: GString = args_map
            .get("--optimized-content-base-url")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        // Mirror the CLI-arg value into the thread-safe static so worker
        // threads see it without going through `DclGlobal::try_singleton()`.
        if !optimized_content_base_url.is_empty() {
            crate::content::content_provider::set_optimized_url_override(
                &optimized_content_base_url.to_string(),
            );
        }
        let skip_gltf_load = args_map.contains_key("--skip-gltf");
        let kill_sky = args_map.contains_key("--kill-sky");
        // bench_mode auto-enabled when gp_benchmark is set, so the desktop
        // CLI doesn't have to pass both. Mobile flips this from
        // deep_link_router.gd when it sees gp-benchmark=true.
        let bench_mode = gp_benchmark || args_map.contains_key("--bench-mode");
        let inspect_scene_title = args_map
            .get("--inspect-scene-title")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();

        // Extract arguments with values
        let asset_server_port = args_map
            .get("--asset-server-port")
            .and_then(|v| v.as_ref())
            .and_then(|s| s.parse::<i32>().ok())
            .unwrap_or(8080);
        let realm = args_map
            .get("--realm")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        let location = args_map
            .get("--location")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        let scene_input_file = args_map
            .get("--scene-input-file")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        let avatars_file = args_map
            .get("--avatars")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        let asset_input_file = args_map
            .get("--asset-input-file")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        let snapshot_folder = args_map
            .get("--snapshot-folder")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        let fake_deeplink = args_map
            .get("--fake-deeplink")
            .and_then(|v| v.as_ref())
            .map(|s| {
                // Strip surrounding quotes if present (Godot editor adds them from project.godot)
                let trimmed = s.trim();
                if (trimmed.starts_with('"') && trimmed.ends_with('"'))
                    || (trimmed.starts_with('\'') && trimmed.ends_with('\''))
                {
                    GString::from(&trimmed[1..trimmed.len() - 1])
                } else {
                    GString::from(s.as_str())
                }
            })
            .unwrap_or_default();
        // Read by the social client from any thread, so they go straight to a static.
        let social_url_override = |key: &str| {
            args_map
                .get(key)
                .and_then(|v| v.as_deref())
                .unwrap_or_default()
                .to_string()
        };
        crate::urls::set_social_url_overrides(
            &social_url_override("--social-api-url"),
            &social_url_override("--social-stream-url"),
        );
        let dcl_env = args_map
            .get("--dclenv")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        let gateway = args_map
            .get("--gateway")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        let fi_benchmark_output = args_map
            .get("--fi-benchmark-output")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        let avatar_impostor_benchmark_output = args_map
            .get("--avatar-impostor-benchmark-output")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default();
        let saved_profile = args_map
            .get("--saved-profile")
            .and_then(|v| v.as_ref())
            .and_then(|s| s.parse::<u32>().ok())
            .map(|n| GString::from(&n.to_string()))
            .unwrap_or_default();

        // An explicit endpoint opts local previews into Pulse as well.
        let pulse_server = args_map
            .get("--pulse-server")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_else(|| {
                std::env::var("PULSE_SERVER")
                    .map(|s| GString::from(s.as_str()))
                    .unwrap_or_default()
            });
        // Naming a realm is explicit intent too: sdk-commands passes --pulse-realm=<lsd key>
        // to a preview engine, where there is no feature-flag verdict to wait on.
        let pulse_realm = args_map
            .get("--pulse-realm")
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_else(|| {
                std::env::var("PULSE_REALM")
                    .map(|s| GString::from(s.as_str()))
                    .unwrap_or_default()
            });
        let pulse = !args_map.contains_key("--no-pulse");
        let pulse_explicit =
            args_map.contains_key("--pulse") || !pulse_server.is_empty() || !pulse_realm.is_empty();
        let livekit_movement = args_map.contains_key("--livekit-movement");
        let no_livekit_movement = args_map.contains_key("--no-livekit-movement");
        let no_livekit = args_map.contains_key("--no-livekit");

        // Convert combined args back to PackedStringArray for storage
        let args: PackedStringArray = args_vec.iter().cloned().collect();

        Self {
            _base: base,
            args,
            args_map,
            arg_definitions: Self::register_arguments(),
            force_mobile,
            skip_lobby,
            skip_lobby_to_menu,
            guest_profile,
            preview_mode,
            scene_test_mode,
            scene_renderer_mode,
            avatar_renderer_mode,
            asset_renderer_mode,
            client_test_mode,
            test_runner,
            clear_cache_startup,
            raycast_debugger,
            network_debugger,
            spawn_avatars,
            debug_minimap,
            debug_panel,
            use_test_input,
            test_camera_tune,
            measure_perf,
            dcl_benchmark,
            benchmark_report,
            fixed_skybox_time,
            developer_mode,
            help_requested,
            only_optimized,
            only_no_optimized,
            only_no_optimized_scene_emotes,
            emote_test_mode,
            stress_test,
            emulate_ios,
            emulate_android,
            landscape,
            asset_server,
            scene_inspector,
            scene_inspector_file,
            test_logging,
            low_spec_warning,
            end_of_device_support_warning,
            below_minspec_warning,
            fi_benchmark_size,
            avatar_impostor_benchmark,
            gp_benchmark,
            optimized_content_base_url,
            skip_gltf_load,
            kill_sky,
            bench_mode,
            inspect_scene_title,
            asset_server_port,
            realm,
            location,
            scene_input_file,
            avatars_file,
            asset_input_file,
            snapshot_folder,
            fake_deeplink,
            dcl_env,
            gateway,
            fi_benchmark_output,
            avatar_impostor_benchmark_output,
            saved_profile,
            dev_intent: GString::from(dev_intent_text.as_str()),
            dev_intent_file: GString::from(dev_intent_file.as_str()),
            dev_intent_title: dev_intent_parsed.title,
            dev_intent_steps: dev_intent_parsed.steps,
            pulse,
            pulse_explicit,
            pulse_server,
            pulse_realm,
            livekit_movement,
            no_livekit_movement,
            no_livekit,
        }
    }
}

#[godot_api]
impl DclCli {
    #[func]
    pub fn set_optimized_content_base_url(&mut self, url: GString) {
        let s = url.to_string();
        crate::content::content_provider::set_optimized_url_override(&s);
        self.optimized_content_base_url = url;
    }

    #[func]
    pub fn has_arg(&self, arg: GString) -> bool {
        self.args_map.contains_key(&arg.to_string())
    }

    /// Title line of the resolved dev intent (`""` when none was passed).
    #[func]
    pub fn get_dev_intent_title(&self) -> GString {
        GString::from(self.dev_intent_title.as_str())
    }

    /// One entry per expected step of the resolved dev intent.
    #[func]
    pub fn get_dev_intent_steps(&self) -> PackedStringArray {
        self.dev_intent_steps
            .iter()
            .map(|step| GString::from(step.as_str()))
            .collect()
    }

    #[func]
    pub fn get_arg(&self, arg: GString) -> GString {
        self.args_map
            .get(&arg.to_string())
            .and_then(|v| v.as_ref())
            .map(GString::from)
            .unwrap_or_default()
    }

    #[func]
    pub fn get_arg_or_default(&self, arg: GString, default: GString) -> GString {
        let value = self.get_arg(arg);
        if value.is_empty() {
            default
        } else {
            value
        }
    }

    #[func]
    pub fn get_all_args(&self) -> PackedStringArray {
        self.args.clone()
    }

    // Helper to parse location string like "52,-52" into Vector2i
    #[func]
    pub fn get_location_vector(&self) -> Vector2i {
        if self.location.is_empty() {
            return Vector2i::MAX;
        }

        let loc_str = self.location.to_string();
        let parts: Vec<&str> = loc_str.split(',').collect();
        if parts.len() == 2 {
            if let (Ok(x), Ok(y)) = (parts[0].parse::<i32>(), parts[1].parse::<i32>()) {
                return Vector2i::new(x, y);
            }
        }
        Vector2i::MAX
    }

    #[func]
    pub fn get_help_text(&self) -> GString {
        let mut help = String::new();
        help.push_str("Decentraland Godot Explorer\n");
        help.push_str("============================\n");
        help.push_str("Usage: godot-explorer [OPTIONS]\n");
        help.push_str("Note: Use --dcl-help instead of --help (which is reserved by Godot)\n\n");

        let mut categories: HashMap<String, Vec<&ArgDefinition>> = HashMap::new();

        // Group by category
        for def in &self.arg_definitions {
            categories
                .entry(def.category.clone())
                .or_default()
                .push(def);
        }

        // Sort categories
        let mut sorted_categories: Vec<_> = categories.keys().collect();
        sorted_categories.sort();

        for category in sorted_categories {
            help.push_str(&format!("{}:\n", category));
            if let Some(args) = categories.get(category) {
                for arg in args {
                    let arg_display = match &arg.arg_type {
                        ArgType::Flag => format!("  {:<30}", arg.name),
                        ArgType::Value(placeholder) => {
                            format!("  {} {:<20}", arg.name, placeholder)
                        }
                    };
                    help.push_str(&format!("{} {}\n", arg_display, arg.description));
                }
            }
            help.push('\n');
        }

        GString::from(&help)
    }

    #[func]
    pub fn is_help_requested(&self) -> bool {
        self.help_requested
    }

    // Singleton access
    pub fn try_singleton() -> Option<Gd<Self>> {
        let res = Engine::singleton()
            .get_main_loop()?
            .cast::<SceneTree>()
            .get_root()?
            .get_node_or_null("DclCli")?
            .try_cast::<Self>();
        res.ok()
    }

    pub fn singleton() -> Gd<Self> {
        Self::try_singleton().expect("Failed to get DclCli singleton!")
    }
}
