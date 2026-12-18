//! Observations for the cold mobile reference run. Never substitute requested settings for readback.
use super::*;
use crate::dcl::SceneId;
use crate::godot_classes::dcl_gltf_container::GltfContainerLoadingState;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const CAMERA: Vector3 = Vector3::new(2.5, 2.0, 9.7);

#[derive(Default)]
pub(super) struct Reference {
    playable_frame: Option<i32>,
    times: Option<(u64, u64)>,
    next_reading: u64,
    readings: Vec<Value>,
    before: Value,
    previous_us: u64,
    invalid: bool,
}

impl Reference {
    pub fn observe(&mut self, loaded: bool) {
        if loaded && self.times.is_none() && in_world() {
            let frame = Engine::singleton().get_frames_drawn();
            if frame > *self.playable_frame.get_or_insert(frame) {
                self.times = dcl_core::Core::get().benchmark_times_ms();
            }
        }
        let now = now_ms();
        if now >= self.next_reading {
            self.next_reading = now + 1000;
            let reading = dcl_core::platform::device().map(|device| device.readings());
            self.readings.push(json!({
                "state": reading.as_ref().map(|r| &r.thermal_state),
                "celsius": reading.as_ref().map(|r| r.temperature_celsius).filter(|t| *t > 0.0),
                "power": reading.as_ref().map(|r| &r.charging_state),
            }));
        }
    }

    pub fn begin(&mut self) {
        self.before = conditions();
        self.previous_us = godot::classes::Time::singleton().get_ticks_usec();
    }

    pub fn frame(&mut self, sample: &mut Map<String, Value>) {
        let now = godot::classes::Time::singleton().get_ticks_usec();
        sample.insert("frame_us".into(), json!(now - self.previous_us));
        self.previous_us = now;
        self.invalid |= !valid_frame();
    }

    pub fn report(&self) -> Value {
        let info = dcl_core::platform::device().map(|d| d.info());
        json!({
            "model": info.as_ref().map(|i| &i.model),
            "os": info.as_ref().map(|i| &i.os_version),
            "build": env!("GODOT_EXPLORER_VERSION"),
            "sha": env!("GODOT_EXPLORER_COMMIT_HASH"),
            "guest": dcl_core::Core::get().with_session(|s| s.counts_as_guest()),
            "cold_ms": self.times.map(|t| t.0), "jump_ms": self.times.map(|t| t.1),
            "thermal": self.readings, "valid_frames": !self.invalid,
            "before": self.before, "after": conditions(),
        })
    }
}

fn in_world() -> bool {
    dcl_core::Core::get()
        .with_app(|app| matches!(app.state(), dcl_core::app::State::InWorld { .. }))
}

pub(super) fn pin_camera(camera: &mut Gd<crate::godot_classes::dcl_camera_3d::DclCamera3D>) {
    camera.set_global_position(CAMERA);
    camera.look_at(POSE_LOOK_AT);
}

fn valid_frame() -> bool {
    let global = DclGlobal::singleton();
    let global = global.bind();
    let Some(camera) = global.player_camera() else {
        return false;
    };
    let pose = camera.get_global_transform();
    camera.is_current()
        && pose.origin.distance_to(CAMERA) < 0.001
        && (-pose.basis.col_c()).dot((POSE_LOOK_AT - CAMERA).normalized()) > 0.99999
        && world::state::player()
            .is_some_and(|p| p.get_global_position().distance_to(POSE_POSITION) < 0.001)
        && !global.dynamic_graphics_manager.bind().is_enabled()
        && !global
            .dynamic_graphics_manager
            .bind()
            .is_thermal_fps_cap_enabled()
        && globals::skybox_time().is_some_and(|t| t.bind().get_normalized_time() == 0.625)
        && root_viewport()
            .is_some_and(|v| v.get_mesh_lod_threshold() == 2.0 && v.get_scaling_3d_scale() == 1.0)
        && camera.get_far() == 300.0
        && DisplayServer::singleton().window_is_focused()
        && in_world()
}

fn conditions() -> Value {
    let runner = globals::scene_runner();
    let runner = runner.bind();
    let id = runner.get_current_parcel_scene_id();
    let Some(scene) = runner.get_scene(&SceneId(id)) else {
        return Value::Null;
    };
    let mapping = &scene.content_mapping;
    let files: BTreeMap<_, _> = mapping.files().iter().collect();
    let digest = Sha256::digest(serde_json::to_vec(&files).expect("string mapping"));
    let models = containers();
    let Some(player) = world::state::player() else {
        return Value::Null;
    };
    let millimeters = |p: Vector3| [p.x, p.y, p.z].map(|x| (x * 1000.0).round() as i32);
    let Some(root) = root_viewport() else {
        return Value::Null;
    };
    let Some(camera) = DclGlobal::singleton().bind().player_camera() else {
        return Value::Null;
    };
    let loading_models = models.iter().filter(|m| m.bind().is_loading()).count();
    let failed_models = models
        .iter()
        .filter(|m| {
            matches!(
                m.bind().get_state(),
                GltfContainerLoadingState::FinishedWithError | GltfContainerLoadingState::NotFound
            )
        })
        .count();
    json!({
        "content": format!("{digest:x}"), "source": mapping.base_url,
        "files": files.len(), "models": models.len(),
        "finished": !models.is_empty() && loading_models == 0,
        "failed_models": failed_models,
        "player_mm": millimeters(player.get_global_position()),
        "camera_mm": millimeters(camera.get_global_position()),
        "viewport": [root.get_size().x, root.get_size().y],
        "scale": root.get_scaling_3d_scale(), "lod": root.get_mesh_lod_threshold(),
        "far": camera.get_far(), "fov": camera.get_fov(),
        "sky": globals::skybox_time().map(|t| t.bind().get_normalized_time()),
        "profile": globals::engine().bind().setting("graphic_profile".into()).try_to::<i32>().ok(),
        "dynamic": DclGlobal::singleton().bind().dynamic_graphics_manager.bind().is_enabled(),
    })
}
