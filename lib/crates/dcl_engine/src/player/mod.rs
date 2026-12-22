//! The local player: locomotion, the camera rig and the input that drives them.

pub mod body;
pub mod camera_clamp;
pub mod camera_controller;
pub mod camera_mode_detector;
pub mod desktop_input;
pub mod free_look_camera;
pub mod jump_action;
pub mod mobile_input;
pub mod movement_systems;
pub mod outline_system;
pub mod pinch_zone;
pub mod rig;
pub(crate) mod scene_driven;
pub mod step_up;
pub mod stuck_detector;
