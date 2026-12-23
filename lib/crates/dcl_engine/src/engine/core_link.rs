//! The engine's end of the app state machine (`dcl_core::app`): it attaches a command queue to the
//! core, runs what the core sends on Godot's main thread, and reports loading back.

use std::rc::Rc;
use std::sync::Arc;

use dcl_core::app::{
    AvatarState, CameraFocus, CommandQueue, Control, Destination, EngineCommand, EngineEvent,
    Parcel, State,
};
use dcl_core::Core;
use godot::classes::{Os, RenderingServer};
use godot::prelude::*;

use super::scene_requests::{EmulatorSink, ShellSink};
use super::{scene_link, screenshot_link, settings_link, DclEngine};

fn destination_args(destination: &Destination) -> VarDictionary {
    let parcel = destination.parcel.unwrap_or(Parcel::new(0, 0));
    vdict! {
        "realm" => destination.realm.clone().unwrap_or_default(),
        "x" => parcel.x,
        "y" => parcel.y,
    }
}

/// `(kind, args)` of the `core_command` signal for a command, `None` for the ones Rust runs itself.
fn signal_payload(command: &EngineCommand) -> Option<(&'static str, VarDictionary)> {
    match command {
        EngineCommand::EnterWorld(destination) => {
            Some(("enter_world", destination_args(destination)))
        }
        EngineCommand::ExitWorld => Some(("exit_world", VarDictionary::new())),
        EngineCommand::ShowAvatarPreview { rect, still } => Some((
            "show_avatar_preview",
            vdict! {
                "x" => rect.x,
                "y" => rect.y,
                "w" => rect.width,
                "h" => rect.height,
                "still" => *still,
            },
        )),
        EngineCommand::HideAvatarPreview => Some(("hide_avatar_preview", VarDictionary::new())),
        EngineCommand::SetRendering(_) => None,
        EngineCommand::ApplyAvatar(avatar) => Some(("apply_avatar", avatar_args(avatar))),
        EngineCommand::CommitAvatar(profile) => {
            Some(("commit_avatar", vdict! { "profile" => profile.clone() }))
        }
        EngineCommand::ApplyLook(avatar) => {
            let mut args = avatar_args(avatar);
            args.set("replace", true);
            Some(("apply_avatar", args))
        }
        EngineCommand::Control(control) => control_payload(control),
        EngineCommand::ApplyLink { .. }
        | EngineCommand::SetBlocked(_)
        | EngineCommand::RetryFailedDownloads => None,
    }
}

fn avatar_args(avatar: &AvatarState) -> VarDictionary {
    let strings = |items: &[String]| {
        items
            .iter()
            .map(|item| GString::from(item.as_str()))
            .collect::<PackedStringArray>()
    };
    vdict! {
        "body_shape" => avatar.body_shape.clone(),
        "wearables" => &strings(&avatar.wearables),
        "emotes" => &strings(&avatar.emotes),
        "skin" => avatar.skin.clone(),
        "hair" => avatar.hair.clone(),
        "eyes" => avatar.eyes.clone(),
    }
}

fn focus_name(focus: CameraFocus) -> &'static str {
    match focus {
        CameraFocus::Overall => "overall",
        CameraFocus::Head => "head",
        CameraFocus::Torso => "torso",
        CameraFocus::Legs => "legs",
        CameraFocus::Feet => "feet",
        CameraFocus::Hands => "hands",
    }
}

/// `(kind, args)` of the `core_command` signal for a shell control; `None` for the ones the core
/// runs itself (avatar edits become `apply_avatar`, scene answers are Rust, a covered world is
/// `set_rendering`).
pub(super) fn control_payload(control: &Control) -> Option<(&'static str, VarDictionary)> {
    Some(match control {
        Control::Teleport { parcel } => ("teleport", vdict! { "x" => parcel.x, "y" => parcel.y }),
        Control::SendChat { text } => ("send_chat", vdict! { "text" => text.clone() }),
        Control::Emote { urn } => ("emote", vdict! { "urn" => urn.clone() }),
        Control::SetHudInsets { insets } => (
            "set_hud_insets",
            vdict! {
                "top" => insets.top,
                "right" => insets.right,
                "bottom" => insets.bottom,
                "left" => insets.left,
            },
        ),
        Control::SetChatWidth { width } => ("set_chat_width", vdict! { "width" => *width }),
        Control::ChatOpen { open } => ("chat_open", vdict! { "open" => *open }),
        Control::HideUi { hidden } => ("hide_ui", vdict! { "hidden" => *hidden }),
        Control::FocusCamera { focus } => {
            ("focus_camera", vdict! { "focus" => focus_name(*focus) })
        }
        Control::PreviewClip { bottom } => ("preview_clip", vdict! { "bottom" => *bottom }),
        Control::SetPreviewUrl { url } => ("set_preview_url", vdict! { "url" => url.clone() }),
        Control::PlayPreviewEmote { urn } => {
            ("play_preview_emote", vdict! { "urn" => urn.clone() })
        }
        Control::StopPreviewEmote => ("stop_preview_emote", VarDictionary::new()),
        Control::PreviewWearable { urn } => ("preview_wearable", vdict! { "urn" => urn.clone() }),
        Control::SetName { name } => ("set_name", vdict! { "name" => name.clone() }),
        Control::PreviewProfile { address } => {
            ("preview_profile", vdict! { "address" => address.clone() })
        }
        Control::Reconnect => ("reconnect", VarDictionary::new()),
        Control::ReloadScene => ("reload_scene", VarDictionary::new()),
        Control::SetWorldSecret { realm, secret } => (
            "set_world_secret",
            vdict! { "realm" => realm.clone(), "secret" => secret.clone() },
        ),
        Control::FocusMode { rect: Some(rect) } => (
            "focus_mode",
            vdict! {
                "x" => rect.x,
                "y" => rect.y,
                "w" => rect.width,
                "h" => rect.height,
            },
        ),
        Control::FocusMode { rect: None } => ("focus_mode", VarDictionary::new()),
        Control::Equip { .. }
        | Control::Unequip { .. }
        | Control::SetBodyShape { .. }
        | Control::SetLook { .. }
        | Control::SetColor { .. }
        | Control::SetEmoteSlot { .. }
        | Control::RandomizeAvatar
        | Control::AnswerSceneRequest { .. }
        | Control::WorldCovered { .. } => return None,
    })
}

impl DclEngine {
    /// The device and build facts every crash report is tagged with, now that the GPU is known.
    fn set_report_context() {
        use crate::godot_classes::dcl_global::DclGlobal;
        use dcl_core::report::{BuildEnvironment, ReportContext};
        let Some(core) = Core::try_get() else {
            return;
        };
        let rendering = RenderingServer::singleton();
        let os = Os::singleton();
        let environment = if DclGlobal::is_production() {
            BuildEnvironment::Production
        } else if DclGlobal::is_staging() {
            BuildEnvironment::Staging
        } else {
            BuildEnvironment::Development
        };
        let physical_ram_bytes = os
            .get_memory_info()
            .get("physical")
            .and_then(|v| v.try_to::<i64>().ok());
        core.hub().set_report_context(
            ReportContext {
                platform: os.get_name().to_string(),
                debug_build: os.is_debug_build(),
                gpu_name: rendering.get_video_adapter_name().to_string(),
                gpu_vendor: rendering.get_video_adapter_vendor().to_string(),
                gpu_api_version: rendering.get_video_adapter_api_version().to_string(),
                locale: os.get_locale().to_string(),
                commit_hash: DclGlobal::get_commit_hash().to_string(),
                physical_ram_bytes,
                attach_branch_info: !DclGlobal::is_production(),
                branch_name: DclGlobal::get_branch_name().to_string(),
                commit_message: DclGlobal::get_commit_message().to_string(),
            },
            environment,
        );
    }

    /// Hands the core the engine's side of each service contract (settings applier, scene
    /// facts, screenshots).
    pub(super) fn register_core_services() {
        Self::set_report_context();
        settings_link::register();
        scene_link::register();
        screenshot_link::register();
    }

    /// Registers this engine with the core's app. Called once the host-driven flow is running.
    pub(super) fn attach_to_core(&mut self) {
        let Some(core) = Core::try_get() else {
            godot_error!("DclEngine: no core to attach to");
            return;
        };
        let queue = Arc::new(CommandQueue::default());
        self.core_commands = Some(queue.clone());
        self.sink = Rc::new(ShellSink);
        core.with_app(|app| app.engine_attach(queue));
    }

    pub(super) fn detach_from_core(&mut self) {
        if self.core_commands.take().is_some() {
            self.sink = Rc::new(EmulatorSink);
            if let Some(core) = Core::try_get() {
                core.with_app(|app| app.engine_detach());
            }
        }
    }

    /// Runs the commands the core queued since the last frame.
    pub(super) fn run_core_commands(&mut self) {
        let Some(queue) = &self.core_commands else {
            return;
        };
        for command in queue.drain() {
            match &command {
                EngineCommand::SetRendering(on) => {
                    RenderingServer::singleton().set_render_loop_enabled(*on);
                }
                EngineCommand::Control(Control::WorldCovered { covered }) => {
                    crate::app::audio_settings::mute_scene(*covered);
                }
                EngineCommand::Control(Control::AnswerSceneRequest { id, accepted }) => {
                    self.answer_scene_request(*id, *accepted);
                }
                EngineCommand::ApplyLink { url, cold } => {
                    // Applying a link binds the engine again (`is_host_driven`, `set_setting`):
                    // without this guard that bind panics and drops the rest of the batch.
                    let _reentrant = self.base_mut();
                    crate::app::global_runtime::apply_launch_link(url, *cold);
                }
                EngineCommand::SetBlocked(addresses) => {
                    let blocked: VarArray = addresses.iter().map(|a| a.to_variant()).collect();
                    crate::fetcher::globals::social_blacklist()
                        .bind_mut()
                        .init_from_blocking_status(blocked);
                }
                EngineCommand::RetryFailedDownloads => {
                    use crate::fetcher::globals;
                    globals::scene_runner().bind_mut().retry_failed_gltfs();
                    globals::scene_fetcher().bind_mut().network_restored();
                    globals::comms().bind_mut().network_restored();
                }
                _ => {}
            }
            if let Some((kind, args)) = signal_payload(&command) {
                self.signals().core_command().emit(kind, &args);
            }
        }
    }

    pub(super) fn report(&self, event: EngineEvent) {
        if self.core_commands.is_some() {
            if let Some(core) = Core::try_get() {
                core.with_app(|app| app.engine_event(event));
            }
        }
    }

    /// Whether the host-driven flow is running: the host finished the core's boot before the engine
    /// started. Emulator and test runs never do, and keep the engine to themselves.
    pub(super) fn core_is_driving() -> bool {
        Core::try_get().is_some_and(|core| core.with_app(|app| *app.state() != State::Booting))
    }
}
