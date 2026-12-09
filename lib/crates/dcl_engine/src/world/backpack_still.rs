//! The still Backpack preview: the avatar preview renders off-screen and each settled frame is
//! saved as a PNG the shell draws in place of the live view.

use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::rc::Rc;

use godot::classes::image::Format;
use godot::classes::sub_viewport::UpdateMode;
use godot::classes::{Image, ProjectSettings};
use godot::prelude::*;

use crate::avatars::preview::AvatarPreview;
use crate::engine::local_task::{await_promise, next_frame, on_core, spawn_local};
use crate::fetcher::globals;

const STILL_DIR: &str = "user://avatar_still";
/// Frames between a request and the capture: the preview refits one or two frames after the
/// avatar loads (`on_avatar_loaded`, then the deferred first-load fit).
const SETTLE_FRAMES: usize = 3;
/// The longest side of a still, in pixels: enough for a phone screen's avatar window.
const MAX_SIDE: i32 = 1280;

#[derive(Default)]
struct Inner {
    active: Cell<bool>,
    running: Cell<bool>,
    again: Cell<bool>,
    /// Bumped by `stop`: a capture that started before it is dropped.
    generation: Cell<u64>,
    counter: Cell<u64>,
    /// The window's size in device pixels.
    size: Cell<Vector2i>,
    last: RefCell<Option<PathBuf>>,
}

#[derive(Clone, Default)]
pub struct Stills {
    inner: Rc<Inner>,
}

impl Stills {
    pub fn is_active(&self) -> bool {
        self.inner.active.get()
    }

    /// Also clears images a killed session left behind.
    pub fn start(&self) {
        if !self.inner.active.replace(true) && self.inner.last.borrow().is_none() {
            let _ = std::fs::remove_dir_all(still_dir());
        }
    }

    /// Drops the capture in flight and deletes the last image.
    pub fn stop(&self) {
        let inner = &self.inner;
        inner.active.set(false);
        inner.again.set(false);
        inner.generation.set(inner.generation.get() + 1);
        if let Some(path) = inner.last.borrow_mut().take() {
            let _ = std::fs::remove_file(path);
        }
    }

    /// True when the size changed.
    pub fn set_size(&self, size: Vector2i) -> bool {
        self.inner.size.replace(size) != size
    }

    /// Captures the preview once it settles; requests during a capture run it once more after.
    pub fn request(&self, preview: Gd<AvatarPreview>) {
        let inner = self.inner.clone();
        if !inner.active.get() {
            return;
        }
        if inner.running.replace(true) {
            inner.again.set(true);
            return;
        }
        spawn_local(async move {
            loop {
                inner.again.set(false);
                capture_once(&inner, &preview).await;
                if !inner.again.get() || !inner.active.get() || !preview.is_instance_valid() {
                    break;
                }
            }
            inner.running.set(false);
        });
    }
}

async fn capture_once(inner: &Rc<Inner>, preview: &Gd<AvatarPreview>) {
    let generation = inner.generation.get();
    for _ in 0..SETTLE_FRAMES {
        next_frame().await;
    }
    let size = output_size(inner.size.get());
    if !preview.is_instance_valid() || generation != inner.generation.get() || size.x <= 0 {
        return;
    }
    let viewport = preview.bind().subviewport.clone();
    let mut preview = preview.clone();
    preview.bind_mut().snap_to_targets();
    // The preview is hidden, so its viewport only renders while a capture asks for it.
    if let Some(mut viewport) = viewport.clone() {
        viewport.set_update_mode(UpdateMode::ALWAYS);
    }
    let promise = preview.bind_mut().async_capture_current_view(size, 1);
    let result = await_promise(promise).await;
    if let Some(mut viewport) = viewport {
        if viewport.is_instance_valid() {
            viewport.set_update_mode(UpdateMode::DISABLED);
        }
    }
    if generation != inner.generation.get() {
        return;
    }
    let Ok(image) = result.try_to::<Gd<Image>>() else {
        tracing::warn!("backpack still: the capture failed");
        return;
    };
    let Some(path) = save(inner, image).await else {
        return;
    };
    if generation != inner.generation.get() {
        let _ = std::fs::remove_file(path);
        return;
    }
    if let Some(previous) = inner.last.borrow_mut().replace(path.clone()) {
        let _ = std::fs::remove_file(previous);
    }
    globals::engine()
        .bind()
        .report_avatar_still(path.to_string_lossy().into_owned());
}

/// The window's size, scaled down to `MAX_SIDE`: the aspect is what keeps the live framing.
fn output_size(window: Vector2i) -> Vector2i {
    let longest = window.x.max(window.y);
    if longest <= MAX_SIDE {
        return window;
    }
    let scale = MAX_SIDE as f32 / longest as f32;
    Vector2i::new(
        (window.x as f32 * scale).round() as i32,
        (window.y as f32 * scale).round() as i32,
    )
}

fn still_dir() -> PathBuf {
    PathBuf::from(
        ProjectSettings::singleton()
            .globalize_path(STILL_DIR)
            .to_string(),
    )
}

/// A new file name per image: the shell's image cache would show a reused one stale. Encoded and
/// written on the core runtime: a window-sized PNG takes long enough to hitch a frame.
async fn save(inner: &Inner, mut image: Gd<Image>) -> Option<PathBuf> {
    let n = inner.counter.get() + 1;
    inner.counter.set(n);
    let path = still_dir().join(format!("{}-{n}.png", std::process::id()));
    image.convert(Format::RGBA8);
    let (width, height) = (image.get_width() as u32, image.get_height() as u32);
    let rgba = image.get_data().to_vec();
    let target = path.clone();
    let written = on_core(async move {
        tokio::task::spawn_blocking(move || write_png(&target, width, height, &rgba)).await
    })
    .await;
    match written {
        Some(Ok(Ok(()))) => Some(path),
        Some(Ok(Err(error))) => {
            tracing::warn!("backpack still: cannot write {path:?}: {error}");
            None
        }
        _ => {
            tracing::warn!("backpack still: the PNG task did not finish");
            None
        }
    }
}

fn write_png(path: &std::path::Path, width: u32, height: u32, rgba: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let file = std::io::BufWriter::new(std::fs::File::create(path)?);
    let mut encoder = png::Encoder::new(file, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    let mut writer = encoder.write_header().map_err(std::io::Error::other)?;
    writer
        .write_image_data(rgba)
        .map_err(std::io::Error::other)?;
    writer.finish().map_err(std::io::Error::other)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_large_window_is_scaled_down_keeping_its_aspect() {
        assert_eq!(
            output_size(Vector2i::new(1080, 2160)),
            Vector2i::new(640, 1280)
        );
        assert_eq!(
            output_size(Vector2i::new(400, 600)),
            Vector2i::new(400, 600)
        );
    }
}
