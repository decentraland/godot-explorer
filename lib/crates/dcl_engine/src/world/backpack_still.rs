//! The still Backpack preview: the avatar preview renders off-screen and each look is saved as one
//! full-body PNG, which the shell frames itself (window size, sheet, the FACE zoom).

use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::rc::Rc;

use godot::classes::image::Format;
use godot::classes::{Image, ProjectSettings};
use godot::prelude::*;

use crate::avatars::preview::full_body;
use crate::avatars::preview::AvatarPreview;
use crate::engine::local_task::{next_frame, on_core, spawn_local};
use crate::fetcher::globals;

const STILL_DIR: &str = "user://avatar_still";
/// Frames between a request and the capture, for the avatar to finish its build.
const SETTLE_FRAMES: usize = 2;

#[derive(Default)]
struct Inner {
    active: Cell<bool>,
    running: Cell<bool>,
    again: Cell<bool>,
    /// Bumped by `stop`: a capture that started before it is dropped.
    generation: Cell<u64>,
    counter: Cell<u64>,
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

    /// Captures the look once it settles; requests during a capture run it once more after.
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
    if !preview.is_instance_valid() || generation != inner.generation.get() {
        return;
    }
    let Some(capture) = full_body::capture(preview.clone()).await else {
        tracing::warn!("backpack still: the capture failed");
        return;
    };
    if generation != inner.generation.get() {
        return;
    }
    let Some(path) = save(inner, capture.image).await else {
        return;
    };
    if generation != inner.generation.get() {
        let _ = std::fs::remove_file(path);
        return;
    }
    if let Some(previous) = inner.last.borrow_mut().replace(path.clone()) {
        let _ = std::fs::remove_file(previous);
    }
    tracing::debug!("backpack still: {path:?}, head {:?}", capture.head);
    globals::engine()
        .bind()
        .report_avatar_still(path.to_string_lossy().into_owned(), capture.head);
}

fn still_dir() -> PathBuf {
    PathBuf::from(
        ProjectSettings::singleton()
            .globalize_path(STILL_DIR)
            .to_string(),
    )
}

/// A new file name per image: the shell's image cache would show a reused one stale. Encoded and
/// written on the core runtime: a full-body PNG takes long enough to hitch a frame.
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
