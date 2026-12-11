mod adaptation_layer_helper;
mod comms;
pub mod engine;
mod ethereum_controller;
mod events;
mod fetch;
#[cfg(feature = "enable_inspector")]
mod inspector;
mod players;
mod portables;
mod restricted_actions;
mod runtime;
mod scene_inspector_ops;
mod testing;
mod text_encoding;
mod websocket;

use crate::comms::truncate_utf8_safe;
use crate::dcl::common::{
    is_scene_log_enabled, CommunicatedWithRenderer, SceneDying, SceneElapsedTime, SceneExitReason,
    SceneLastJsTickUs, SceneLogLevel, SceneLogMessage, SceneLogs, SceneMainCrdtFileContent,
    SceneRendererDelta, SceneStartTime,
};
use crate::dcl::scene_apis::{LocalCall, RpcCall};

use super::crdt::{
    message::{process_many_messages, process_many_messages_with_logging},
    CrdtLoggingContext, SceneCrdtState,
};
use super::serialization::reader::DclReader;
use super::{RendererResponse, SceneId, SceneResponse, SpawnDclSceneData};
use scene_inspector_ops::SceneDebugFlag;

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use deno_core::error::JsError;
use deno_core::{
    error::{generic_error, AnyError},
    include_js_files, op2, Extension, OpState, RuntimeOptions,
};
use deno_core::{JsRuntime, OpDecl, PollEventLoopOptions};
use once_cell::sync::Lazy;
use serde::Serialize;
use tokio::sync::mpsc::Receiver;
use v8::IsolateHandle;

use crate::realm::scene_definition::SceneEntityDefinition;

/// Helper struct for consistent tracing prefixes with title and parcel info
struct SceneLogInfo {
    scene_id: SceneId,
    title: String,
    parcel: String,
}

impl SceneLogInfo {
    fn new(scene_id: SceneId, scene_def: &SceneEntityDefinition) -> Self {
        let title = scene_def
            .scene_meta_scene
            .display
            .as_ref()
            .and_then(|d| d.title.clone())
            .unwrap_or_else(|| "untitled".to_string());
        let base = scene_def.scene_meta_scene.scene.base;
        let parcel = format!("{},{}", base.x, base.y);
        Self {
            scene_id,
            title,
            parcel,
        }
    }

    fn prefix(&self) -> String {
        format!(
            "[scene {:?} '{}' @{}]",
            self.scene_id, self.title, self.parcel
        )
    }
}

#[cfg(feature = "enable_inspector")]
use inspector::InspectorServer;
#[cfg(feature = "enable_inspector")]
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
#[cfg(not(feature = "enable_inspector"))]
pub struct InspectorServer;

/// Global map of V8 isolate handles for emergency termination.
/// Used by scene_manager to force-terminate scenes that don't respond to kill signals.
pub static VM_HANDLES: Lazy<std::sync::Mutex<HashMap<SceneId, IsolateHandle>>> =
    Lazy::new(Default::default);

/// Process-wide V8 flags for every scene isolate.
///
/// `--no-expose-wasm` keeps the `WebAssembly` global off the scene sandbox:
/// scenes are untrusted content and no SDK feature needs Wasm.
const SCENE_V8_FLAGS: &[&str] = &["--no-expose-wasm"];

/// must be called from main thread on linux before any isolates are created
pub fn init_runtime() {
    // V8 only reads flags until it is initialized, which the first
    // `JsRuntime::new` does -- so they have to be set here, not per runtime.
    let argv: Vec<String> = std::iter::once("dclgodot".to_owned())
        .chain(SCENE_V8_FLAGS.iter().map(|flag| (*flag).to_owned()))
        .collect();
    let rejected = deno_core::v8_set_flags(argv);
    if rejected.len() > 1 {
        tracing::error!("V8 did not understand flags: {:?}", &rejected[1..]);
    }

    let _ = deno_core::v8::Platform::new(1, false);
}

pub fn create_runtime(inspect: bool) -> (deno_core::JsRuntime, Option<InspectorServer>) {
    let mut ops = vec![op_require(), op_log(), op_error()];

    let op_sets: Vec<Vec<deno_core::OpDecl>> = vec![
        engine::ops(),
        adaptation_layer_helper::ops(),
        runtime::ops(),
        fetch::ops(),
        websocket::ops(),
        text_encoding::ops(),
        restricted_actions::ops(),
        portables::ops(),
        players::ops(),
        events::ops(),
        testing::ops(),
        ethereum_controller::ops(),
        comms::ops(),
        scene_inspector_ops::ops(),
    ];

    // add plugin registrations
    let mut op_map = HashMap::new();
    for set in op_sets {
        for op in &set {
            // explicitly record the ones we added so we can remove deno_fetch imposters
            op_map.insert(op.name, *op);
        }
        ops.extend(set);
    }

    let ext = Extension {
        name: "decentraland",
        ops: ops.into(),
        esm_files: include_js_files!(
            GodotExplorer
            dir "src/dcl/js/js_modules",
            "main.js",
        )
        .to_vec()
        .into(),
        esm_entry_point: Some("ext:GodotExplorer/main.js"),
        middleware_fn: Some(Box::new(move |op: OpDecl| -> OpDecl {
            if let Some(custom_op) = op_map.get(&op.name) {
                tracing::debug!("replace: {}", op.name);
                op.with_implementation_from(custom_op)
            } else {
                op
            }
        })),
        ..Default::default()
    };

    // create runtime
    #[allow(unused_mut)]
    let mut runtime = deno_core::JsRuntime::new(RuntimeOptions {
        extensions: vec![ext],
        inspector: inspect,
        ..Default::default()
    });

    // ICU data is loaded by the first JsRuntime::new, so its default locale can only be set now.
    crate::godot_classes::dcl_scene_locale::init_icu_default_locale();

    #[cfg(feature = "enable_inspector")]
    if inspect {
        tracing::debug!(
            "[{}] inspector attached",
            std::thread::current().name().unwrap()
        );
        let server = InspectorServer::new(
            SocketAddr::new(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)), 9222),
            "godot-explorer",
        );
        server.register_inspector("decentraland".to_owned(), &mut runtime, true);
        (runtime, Some(server))
    } else {
        (runtime, None)
    }

    #[cfg(not(feature = "enable_inspector"))]
    if inspect {
        panic!("can't inspect without `enable_inspector` feature")
    } else {
        (runtime, None)
    }
}

/// Helper to send RemoveGodotScene response to the main thread.
/// This properly notifies the scene manager that the thread is exiting.
/// `failure` is the error that ended the runtime, if any: it is appended as the
/// last log line so the scene manager reports it as the crash reason (and the
/// in-app console shows why the scene died) instead of whatever the content
/// happened to log last.
fn send_remove_godot_scene(
    state: &Rc<RefCell<OpState>>,
    scene_id: SceneId,
    failure: Option<String>,
) {
    let mut op_state = state.borrow_mut();
    let mut logs = op_state.take::<SceneLogs>();
    if let Some(message) = failure {
        let timestamp = op_state
            .try_borrow::<SceneElapsedTime>()
            .map(|t| t.0 as f64)
            .unwrap_or(0.0);
        logs.0.push(SceneLogMessage {
            timestamp,
            level: SceneLogLevel::SystemError,
            message,
        });
    }
    let sender = op_state.borrow_mut::<std::sync::mpsc::SyncSender<SceneResponse>>();
    let _ = sender.send(SceneResponse::RemoveGodotScene(scene_id, logs.0));
}

// main scene processing thread - constructs an isolate and runs the scene
#[allow(clippy::too_many_arguments)]
pub(crate) fn scene_thread(
    thread_receive_from_main: Receiver<RendererResponse>,
    scene_crdt: Arc<Mutex<SceneCrdtState>>,
    spawn_dcl_scene_data: SpawnDclSceneData,
) {
    let mut scene_main_crdt = None;

    let scene_id = spawn_dcl_scene_data.scene_id;
    let should_debug = spawn_dcl_scene_data.should_debug;

    // Lifecycle logging: each `if should_debug` guard below emits a
    // SceneLifecycleEvent at the exact point in the scene thread where the
    // event happens. They are intentionally kept inline (not extracted into a
    // loop or macro) because each call site has unique arguments (tick, dt,
    // error) and sits at a distinct control-flow position. The actual logging
    // work lives behind `#[cold] #[inline(never)]` helpers, so the hot path
    // only pays for a single predictable branch when `should_debug` is false.
    let scene_entity_definition = spawn_dcl_scene_data.scene_entity_definition;
    if should_debug {
        let title = scene_entity_definition.get_title().to_string();
        let base = scene_entity_definition.get_base_parcel();
        crate::tools::scene_inspector::log_scene_init_event(
            scene_id.0,
            if title.is_empty() { None } else { Some(title) },
            Some(format!("{},{}", base.x, base.y)),
        );
    }
    let log_info = SceneLogInfo::new(scene_id, &scene_entity_definition);
    let local_main_js_file_path = spawn_dcl_scene_data.local_main_js_file_path;
    let local_main_crdt_file_path = spawn_dcl_scene_data.local_main_crdt_file_path;
    let content_mapping = spawn_dcl_scene_data.content_mapping;
    let thread_sender_to_main = spawn_dcl_scene_data.thread_sender_to_main;
    let testing_mode = spawn_dcl_scene_data.testing_mode;
    let fixed_skybox_time = spawn_dcl_scene_data.fixed_skybox_time;
    let ethereum_provider = spawn_dcl_scene_data.ethereum_provider;
    let ephemeral_wallet = spawn_dcl_scene_data.ephemeral_wallet;
    let realm_info = spawn_dcl_scene_data.realm_info;
    let maybe_network_inspector_sender = spawn_dcl_scene_data.network_inspector_sender;

    // on main.crdt detected
    if !local_main_crdt_file_path.is_empty() {
        let file = godot::classes::FileAccess::open(
            &godot::prelude::GString::from(local_main_crdt_file_path.as_str()),
            godot::classes::file_access::ModeFlags::READ,
        );

        if let Some(mut file) = file {
            let len = file.get_length() as i64;
            let buf = file.get_buffer(len).to_vec();

            tracing::info!(
                "{} main.crdt: raw_size={} bytes",
                log_info.prefix(),
                buf.len()
            );

            let mut stream = DclReader::new(&buf);
            let mut scene_crdt_state = scene_crdt.lock().unwrap();

            if should_debug {
                use crate::tools::scene_inspector::{get_logger_sender, CrdtDirection};

                let logging_ctx = get_logger_sender().map(|sender| {
                    CrdtLoggingContext::new(sender, scene_id.0, 0, CrdtDirection::SceneToRenderer)
                });

                process_many_messages_with_logging(
                    &mut stream,
                    &mut scene_crdt_state,
                    logging_ctx.as_ref(),
                );
                crate::tools::scene_inspector::log_lifecycle_event(
                    scene_id.0,
                    crate::tools::scene_inspector::SceneLifecycleEvent::MainCrdtLoaded,
                    None,
                    None,
                    None,
                );
            } else {
                process_many_messages(&mut stream, &mut scene_crdt_state);
            }

            let dirty = scene_crdt_state.take_dirty();

            tracing::info!(
                "{} main.crdt: dirty_lww_components={}, dirty_gos_components={}, entities_born={}, entities_died={}",
                log_info.prefix(),
                dirty.lww.len(),
                dirty.gos.len(),
                dirty.entities.born.len(),
                dirty.entities.died.len()
            );

            for (component_id, entities) in dirty.lww.iter() {
                tracing::info!(
                    "{}   LWW component {} has {} dirty entities",
                    log_info.prefix(),
                    component_id.0,
                    entities.len()
                );
            }
            for (component_id, entities) in dirty.gos.iter() {
                tracing::info!(
                    "{}   GOS component {} has {} dirty entities",
                    log_info.prefix(),
                    component_id.0,
                    entities.len()
                );
            }

            // Pass raw bytes directly to JS — the SDK needs ALL components
            // (including ones unknown to Godot) for scene logic like PointerEvents.
            // Only the renderer side (dirty_crdt_state above) filters to known components.
            scene_main_crdt = Some(buf);

            thread_sender_to_main
                .send(SceneResponse::Ok {
                    scene_id,
                    dirty_crdt_state: Box::new(dirty),
                    logs: Vec::new(),
                    js_tick_us: 0,
                    rpc_calls: Vec::new(),
                    deno_memory_stats: None,
                })
                .expect("error sending scene response!!");
        }
    }

    let file = godot::classes::FileAccess::open(
        &godot::prelude::GString::from(local_main_js_file_path.as_str()),
        godot::classes::file_access::ModeFlags::READ,
    );

    if file.is_none() {
        let err_string = format!("Scene `{local_main_js_file_path}` not found - file is none");
        if let Err(send_err) =
            thread_sender_to_main.send(SceneResponse::Error(scene_id, format!("{err_string:?}")))
        {
            tracing::error!("error sending error: {send_err:?}. original error {err_string:?}")
        }
        return;
    }

    // Read by the SDK when its ECS loads; `update_tween` plays the sequences instead.
    let sdk_globals = if scene_entity_definition.native_tween_sequence() {
        "globalThis.ENABLE_SDK_TWEEN_SEQUENCE = false;"
    } else {
        ""
    };
    let scene_code = format!(
        "{sdk_globals}var module = {{ exports: {{}} }};(function(){{{}}})();module.exports.__after__ = async function() {{}};module.exports",
        file.unwrap().get_as_text()
    );

    let (mut runtime, inspector) = create_runtime(spawn_dcl_scene_data.inspect);

    // store handle
    let vm_handle = runtime.v8_isolate().thread_safe_handle();
    let mut guard = VM_HANDLES.lock().unwrap();
    guard.insert(scene_id, vm_handle);
    drop(guard);

    let state = runtime.op_state();

    state.borrow_mut().put(thread_sender_to_main);
    state
        .borrow_mut()
        .put(Arc::new(tokio::sync::Mutex::new(thread_receive_from_main)));
    state.borrow_mut().put(ethereum_provider);

    if let Some(network_inspector_sender) = maybe_network_inspector_sender {
        state.borrow_mut().put(network_inspector_sender);
    }

    state.borrow_mut().put(scene_id);
    state.borrow_mut().put(scene_crdt);

    state.borrow_mut().put(ephemeral_wallet);
    state.borrow_mut().put(scene_entity_definition);

    state.borrow_mut().put(realm_info);

    state.borrow_mut().put(Vec::<RpcCall>::new());
    state.borrow_mut().put(Vec::<LocalCall>::new());

    state.borrow_mut().put(SceneEnv {
        enable_know_env: testing_mode,
        testing_enable: testing_mode,
        fixed_skybox_time,
    });

    if let Some(scene_main_crdt) = scene_main_crdt {
        state
            .borrow_mut()
            .put(SceneMainCrdtFileContent(scene_main_crdt));
    }

    state.borrow_mut().put(content_mapping);

    state.borrow_mut().put(SceneLogs(Vec::new()));
    state.borrow_mut().put(SceneElapsedTime(0.0));
    state.borrow_mut().put(SceneRendererDelta(0.0));
    state.borrow_mut().put(SceneLastJsTickUs(0));
    state.borrow_mut().put(SceneDying(false));
    state
        .borrow_mut()
        .put(SceneStartTime(std::time::SystemTime::now()));

    // Initialize Deno memory stats tracking
    state.borrow_mut().put(super::DenoMemoryStats::default());

    // Per-scene debug flag and tick counter consumed by the engine ops.
    // Both are inserted unconditionally so the hot path can read them with a
    // single `borrow::<T>()` call instead of a fallible `try_borrow`.
    {
        let mut op_state = state.borrow_mut();
        op_state.put(SceneDebugFlag(should_debug));
        op_state.put(engine::SceneTickCounter(std::cell::Cell::new(0)));
    }

    if inspector.is_some() {
        // TODO: maybe send a message to announce the inspector is being waited
        tracing::debug!("Inspector is waiting...");

        runtime
            .inspector()
            .borrow_mut()
            .wait_for_session_and_break_on_next_statement();
    }

    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_time()
        .enable_io()
        .build()
        .unwrap();

    tracing::info!(
        "{} loading scene code (size={} bytes)",
        log_info.prefix(),
        scene_code.len()
    );
    let script = rt.block_on(async { runtime.execute_script("<loader>", scene_code) });

    let script = match script {
        Err(e) => {
            tracing::error!("{} script load error: {}", log_info.prefix(), e);
            send_remove_godot_scene(&state, scene_id, Some(format!("script load error: {}", e)));
            return;
        }
        Ok(script) => script,
    };

    if should_debug {
        crate::tools::scene_inspector::log_lifecycle_event(
            scene_id.0,
            crate::tools::scene_inspector::SceneLifecycleEvent::ScriptLoaded,
            None,
            None,
            None,
        );
        crate::tools::scene_inspector::log_lifecycle_event(
            scene_id.0,
            crate::tools::scene_inspector::SceneLifecycleEvent::OnStart,
            None,
            None,
            None,
        );
    }

    let result =
        rt.block_on(async { run_script(&mut runtime, &script, "onStart", |_| Vec::new()).await });
    if let Err(e) = result {
        tracing::error!("{} script onStart error: {}", log_info.prefix(), e);

        if should_debug {
            crate::tools::scene_inspector::log_lifecycle_event(
                scene_id.0,
                crate::tools::scene_inspector::SceneLifecycleEvent::OnStartEnd,
                None,
                None,
                Some(format!("{}", e)),
            );
        }

        send_remove_godot_scene(
            &state,
            scene_id,
            Some(format!("script onStart error: {}", e)),
        );
        return;
    }

    if should_debug {
        crate::tools::scene_inspector::log_lifecycle_event(
            scene_id.0,
            crate::tools::scene_inspector::SceneLifecycleEvent::OnStartEnd,
            None,
            None,
            None,
        );
    }

    // Workaround: this piece of code is to make v8-runtime to process the microqueue tasks
    //  and let it to tokio-runtime resolve the promises (futures)
    rt.block_on(async {
        let magic_duration = tokio::time::Duration::from_millis(0);
        tokio::time::sleep(magic_duration).await;
        let _ = run_script(&mut runtime, &script, "__after__", |_| Vec::new()).await;
        tokio::time::sleep(magic_duration).await;
    });

    let start_time = std::time::Instant::now();
    // Wall-clock cursor, only used before the renderer has shipped a frame delta.
    let mut wall_elapsed = Duration::default();
    // Scene time: the sum of every dt handed to onUpdate.
    let mut elapsed = Duration::default();
    let mut reported_error_filter = 0;
    let mut last_memory_stats_update = std::time::Instant::now();

    let mut tick_counter: u32 = 0;
    let mut last_update_error = String::new();

    loop {
        // Scene time advances with rendered frames: every reply carries the
        // frame delta accumulated since the previous one (see
        // RendererResponse::Ok::delta_seconds). Wall clock only as a fallback.
        let wall_now = start_time.elapsed();
        let wall_dt = wall_now.saturating_sub(wall_elapsed);
        wall_elapsed = wall_now;
        let dt = match state.borrow_mut().try_take::<SceneRendererDelta>() {
            Some(SceneRendererDelta(seconds)) if seconds.is_finite() && seconds > 0.0 => {
                Duration::from_secs_f32(seconds.min(3600.0))
            }
            _ => wall_dt,
        };
        elapsed += dt;

        state
            .borrow_mut()
            .put(SceneElapsedTime(elapsed.as_secs_f32()));

        if should_debug {
            tick_counter += 1;
            // Sync to OpState so op_crdt_send_to_renderer and
            // op_crdt_recv_wait log the correct frame tick.
            state
                .borrow()
                .borrow::<engine::SceneTickCounter>()
                .0
                .set(tick_counter);

            crate::tools::scene_inspector::log_lifecycle_event(
                scene_id.0,
                crate::tools::scene_inspector::SceneLifecycleEvent::OnUpdate,
                Some(tick_counter),
                Some(dt.as_secs_f64()),
                None,
            );
        }

        // run the onUpdate function
        let result = rt.block_on(async {
            run_script(&mut runtime, &script, "onUpdate", |scope| {
                vec![v8::Number::new(scope, dt.as_secs_f64()).into()]
            })
            .await
        });

        if let Err(e) = result {
            reported_error_filter += 1;
            if reported_error_filter <= 10 {
                let err_str = format!("{:?}", e);
                last_update_error = err_str.clone();

                if should_debug {
                    crate::tools::scene_inspector::log_lifecycle_event(
                        scene_id.0,
                        crate::tools::scene_inspector::SceneLifecycleEvent::OnUpdateEnd,
                        Some(tick_counter),
                        Some(dt.as_secs_f64()),
                        Some(err_str.clone()),
                    );
                }

                if let Ok(err) = e.downcast::<JsError>() {
                    tracing::error!(
                        "{} script error onUpdate: {} msg {:?} @ {:?}",
                        log_info.prefix(),
                        err_str,
                        err.message,
                        err
                    );
                } else {
                    tracing::error!("{} script error onUpdate: {}", log_info.prefix(), err_str);
                }
                if reported_error_filter == 10 {
                    tracing::error!(
                        "{} not logging any further uncaught errors.",
                        log_info.prefix()
                    );
                }
            }

            if reported_error_filter == 10
                && state
                    .borrow()
                    .try_borrow::<CommunicatedWithRenderer>()
                    .is_none()
            {
                tracing::error!(
                    "{} too many errors without renderer interaction: shutting down",
                    log_info.prefix()
                );
                state.borrow_mut().put(SceneExitReason(format!(
                    "too many onUpdate errors without renderer interaction: {}",
                    last_update_error
                )));
                break;
            }
        } else if should_debug {
            let duration_us = state
                .borrow()
                .try_borrow::<SceneLastJsTickUs>()
                .map(|v| v.0 as u64);
            crate::tools::scene_inspector::log_lifecycle_event_timed(
                scene_id.0,
                crate::tools::scene_inspector::SceneLifecycleEvent::OnUpdateEnd,
                Some(tick_counter),
                Some(dt.as_secs_f64()),
                None,
                duration_us,
            );
        }

        // Collect V8 heap statistics every second
        if last_memory_stats_update.elapsed() >= Duration::from_secs(1) {
            let mut heap_stats = v8::HeapStatistics::default();
            runtime.v8_isolate().get_heap_statistics(&mut heap_stats);

            let deno_stats = super::DenoMemoryStats {
                total_heap_size_bytes: heap_stats.total_heap_size(),
                used_heap_size_bytes: heap_stats.used_heap_size(),
                heap_size_limit_bytes: heap_stats.heap_size_limit(),
                external_memory_bytes: heap_stats.external_memory(),
            };

            state.borrow_mut().put(deno_stats);
            last_memory_stats_update = std::time::Instant::now();
        }

        let value = state.borrow().borrow::<SceneDying>().0;
        if value {
            tracing::debug!("{} shutting down", log_info.prefix());
            break;
        }

        state.borrow_mut().try_take::<CommunicatedWithRenderer>();
    }

    if should_debug {
        crate::tools::scene_inspector::log_lifecycle_event(
            scene_id.0,
            crate::tools::scene_inspector::SceneLifecycleEvent::SceneShutdown,
            None,
            None,
            None,
        );
    }

    let exit_reason = state
        .borrow_mut()
        .try_take::<SceneExitReason>()
        .map(|r| r.0);
    send_remove_godot_scene(&state, scene_id, exit_reason);
    runtime.v8_isolate().terminate_execution();

    tracing::debug!("{} thread exited", log_info.prefix());

    // std::thread::sleep(Duration::from_millis(5000));
}

// helper to setup, acquire, run and return results from a script function
async fn run_script(
    runtime: &mut JsRuntime,
    script: &v8::Global<v8::Value>,
    fn_name: &str,
    arg_fn: impl for<'a> Fn(&mut v8::HandleScope<'a>) -> Vec<v8::Local<'a, v8::Value>>,
) -> Result<(), AnyError> {
    // set up scene i/o
    let op_state = runtime.op_state();
    op_state.borrow_mut().put(());

    let promise = {
        let scope = &mut runtime.handle_scope();
        let script_this = v8::Local::new(scope, script.clone());
        // get module
        let script = v8::Local::<v8::Object>::try_from(script_this).unwrap();

        // get function
        let target_function =
            v8::String::new_from_utf8(scope, fn_name.as_bytes(), v8::NewStringType::Internalized)
                .unwrap();
        let Some(target_function) = script.get(scope, target_function.into()) else {
            // function not define, is that an error ?
            // debug!("{fn_name} is not defined");
            return Err(AnyError::msg(format!("{fn_name} is not defined")));
        };
        let Ok(target_function) = v8::Local::<v8::Function>::try_from(target_function) else {
            // error!("{fn_name} is not a function");
            return Err(AnyError::msg(format!("{fn_name} is not a function")));
        };

        // get args
        let args = arg_fn(scope);

        // call
        let res = target_function.call(scope, script_this, &args);
        let Some(res) = res else {
            // error!("{fn_name} did not return a promise");
            return Err(AnyError::msg(format!("{fn_name} did not return a promise")));
        };

        drop(args);
        v8::Global::new(scope, res)
    };

    let f = runtime.resolve(promise);
    runtime
        .with_event_loop_promise(f, PollEventLoopOptions::default())
        .await
        .map(|_| ())
}

// synchronously returns a string containing JS code from the file system
#[op2]
#[string]
fn op_require(
    state: &mut OpState,
    #[string] module_spec: String,
) -> Result<String, deno_core::error::AnyError> {
    match module_spec.as_str() {
        // core module load
        "~system/CommunicationsController" => {
            Ok(include_str!("js_modules/CommunicationsController.js").to_owned())
        }
        "~system/EngineApi" => Ok(include_str!("js_modules/EngineApi.js").to_owned()),
        "~system/EnvironmentApi" => Ok(include_str!("js_modules/EnvironmentApi.js").to_owned()),
        "~system/EthereumController" => {
            Ok(include_str!("js_modules/EthereumController.js").to_owned())
        }
        "~system/Players" => Ok(include_str!("js_modules/Players.js").to_owned()),
        "~system/PortableExperiences" => {
            Ok(include_str!("js_modules/PortableExperiences.js").to_owned())
        }
        "~system/RestrictedActions" => {
            Ok(include_str!("js_modules/RestrictedActions.js").to_owned())
        }
        "fetch" => Ok(include_str!("js_modules/fetch.js").to_owned()),
        "ws" => Ok(include_str!("js_modules/ws.js").to_owned()),
        "text_encoding" => Ok(include_str!("js_modules/text_encoding.js").to_owned()),
        "~system/Runtime" => Ok(include_str!("js_modules/Runtime.js").to_owned()),
        "~system/Scene" => Ok(include_str!("js_modules/Scene.js").to_owned()),
        "~system/SceneCredits" => Ok(include_str!("js_modules/SceneCredits.js").to_owned()),
        "~system/SignedFetch" => Ok(include_str!("js_modules/SignedFetch.js").to_owned()),
        "~system/Testing" => Ok(include_str!("js_modules/Testing.js").to_owned()),
        "~system/UserActionModule" => Ok(include_str!("js_modules/UserActionModule.js").to_owned()),
        "~system/UserIdentity" => Ok(include_str!("js_modules/UserIdentity.js").to_owned()),
        "~system/CommsApi" => Ok(include_str!("js_modules/CommsApi.js").to_owned()),
        "~system/AdaptationLayerHelper" => {
            Ok(include_str!("js_modules/AdaptationLayerHelper.js").to_owned())
        }
        "env" => Ok(get_env_for_scene(state)),
        _ => Err(generic_error(format!(
            "invalid module request `{module_spec}`"
        ))),
    }
}

/// Sends a console log/error message to the Scene Inspector channel if
/// debugging is enabled. Shared by `op_log` and `op_error` to avoid duplicated
/// blocks.
#[cold]
#[inline(never)]
fn maybe_send_log_to_scene_inspector(op_state: &OpState, op_name: &str, message: &str) {
    if op_state
        .try_borrow::<scene_inspector_ops::SceneDebugFlag>()
        .map(|f| f.0)
        .unwrap_or(false)
    {
        if let Some(sender) = crate::tools::scene_inspector::get_logger_sender() {
            let scene_id = op_state.try_borrow::<SceneId>().map(|id| id.0).unwrap_or(0);
            crate::tools::scene_inspector::try_send_entry(
                &sender,
                crate::tools::scene_inspector::SceneInspectorEntry::OpCallStart(
                    crate::tools::scene_inspector::OpCallStartEntry {
                        call_id: 0,
                        scene_id,
                        timestamp_ms: crate::tools::scene_inspector::current_timestamp_ms(),
                        op_name: op_name.to_string(),
                        args: Some(serde_json::Value::String(message.to_string())),
                    },
                ),
            );
        }
    }
}

#[op2(fast)]
fn op_log(state: Rc<RefCell<OpState>>, #[string] mut message: String, immediate: bool) {
    if !is_scene_log_enabled() {
        return;
    }

    if message.len() > 8192 {
        tracing::warn!("log message too long, truncating");
        message = truncate_utf8_safe(&message, 8192).to_string();
    }

    if immediate {
        tracing::debug!("{}", message);
    } else {
        tracing::debug!("{}", message);
    }

    maybe_send_log_to_scene_inspector(&state.borrow(), "op_log", &message);

    let time = state.borrow().borrow::<SceneElapsedTime>().0;
    state
        .borrow_mut()
        .borrow_mut::<SceneLogs>()
        .0
        .push(SceneLogMessage {
            timestamp: time as f64,
            level: SceneLogLevel::Log,
            message,
        })
}

#[op2(fast)]
fn op_error(state: Rc<RefCell<OpState>>, #[string] mut message: String, immediate: bool) {
    if !is_scene_log_enabled() {
        return;
    }

    if message.len() > 8192 {
        tracing::warn!("log message too long, truncating");
        message = truncate_utf8_safe(&message, 8192).to_string();
    }

    if immediate {
        tracing::error!("{}", message);
    }
    tracing::debug!("{}", message);

    maybe_send_log_to_scene_inspector(&state.borrow(), "op_error", &message);

    let time = state.borrow().borrow::<SceneElapsedTime>().0;
    state
        .borrow_mut()
        .borrow_mut::<SceneLogs>()
        .0
        .push(SceneLogMessage {
            timestamp: time as f64,
            level: SceneLogLevel::SceneError,
            message,
        })
}

#[derive(Serialize)]
pub struct SceneEnv {
    pub enable_know_env: bool,
    pub testing_enable: bool,
    pub fixed_skybox_time: bool,
}

fn get_env_for_scene(state: &mut OpState) -> String {
    let scene_env = state.borrow::<SceneEnv>();
    if scene_env.enable_know_env {
        let scene_env_json = serde_json::to_string(scene_env).unwrap();
        format!("module.exports = {}", scene_env_json)
    } else {
        "module.exports = {}".to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::{create_runtime, init_runtime};

    /// Reads back a JS expression from a freshly booted scene runtime.
    fn eval(source: &'static str) -> String {
        init_runtime();
        let (mut runtime, _) = create_runtime(false);
        let value = runtime.execute_script("<wasm_test>", source).unwrap();
        let scope = &mut runtime.handle_scope();
        v8::Local::new(scope, value).to_rust_string_lossy(scope)
    }

    /// Scenes are untrusted content: the sandbox must not hand them a Wasm
    /// compiler. Every entry point (`instantiate`, `compile`, `validate`,
    /// `Memory`, the streaming pair) hangs off the `WebAssembly` global, so
    /// asserting the namespace is gone covers all of them at once.
    ///
    /// `Deno.core` keeps `setWasmStreamingCallback`/`abortWasmStreaming` (it is
    /// frozen, so we cannot strip them), but they are unreachable plumbing:
    /// only `WebAssembly.compileStreaming`/`instantiateStreaming` invoke that
    /// callback, and neither exists any more.
    #[test]
    fn scene_sandbox_exposes_no_wasm_api() {
        assert_eq!(eval("typeof globalThis.WebAssembly"), "undefined");

        let leftovers = eval(
            "Object.getOwnPropertyNames(globalThis)
                .filter(name => /wasm|assembly/i.test(name))
                .join(',')",
        );
        assert_eq!(leftovers, "", "wasm API still reachable from scene code");
    }
}
