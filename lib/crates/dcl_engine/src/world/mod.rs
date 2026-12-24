//! The world the engine runs and the host that drives it for the shell: the explorer scene, its
//! controls, the avatar-only scene, the chat commands and the commands the core sends.

pub mod api;
pub mod avatar_host;
mod backpack;
mod backpack_still;
pub mod chat;
mod chat_commands;
mod controls;
pub mod enter;
pub mod explorer;
mod host;
mod hud;
mod navigate;
mod nearby;
mod preview_place;
mod session_watch;
pub mod state;
mod tick;
mod video_focus;

pub use chat_commands::submit_message;
pub use controls::{capture_mouse, release_mouse, reset_cursor_position, set_cursor_position};
pub(crate) use host::release_engine_objects as release_host_engine_objects;
pub use host::EngineHost;
pub use host::{refresh_identity_avatar, reset_avatar_preview};
