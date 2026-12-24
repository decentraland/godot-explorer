//! Focus Mode's video: the screen the player tapped, drawn where the shell leaves room for it, over
//! a black backdrop, while the world stops drawing. The shell draws everything else.

use std::cell::{Cell, RefCell};

use dcl_core::app::FocusVideo;
use godot::classes::control::{LayoutPreset, MouseFilter};
use godot::classes::texture_rect::{ExpandMode, StretchMode};
use godot::classes::{CanvasLayer, ColorRect, Node, Texture2D, TextureRect};
use godot::prelude::*;

use super::{api, state};
use crate::fetcher::globals;
use crate::godot_classes::dcl_video_player::DclVideoPlayer;

/// Width over height until the stream's first frame.
const DEFAULT_ASPECT: f32 = 16.0 / 9.0;
/// `get_backend_texture` hands out a 2x2 placeholder before the first frame.
const PLACEHOLDER_MAX_SIZE: i32 = 2;
/// Over the scene UI and the HUD; the phone frame overlay (100) stays on top.
const LAYER: i32 = 90;
/// The only canvas the viewport draws meanwhile (the scene UI and the HUD are culled).
const FOCUS_CANVAS_LAYER: u32 = 1 << 18;

pub struct VideoFocus {
    /// The node the canvas layer hangs from.
    host: Gd<Node>,
    /// The tapped screen, until Focus Mode ends or the screen goes away.
    player: RefCell<Option<Gd<DclVideoPlayer>>>,
    layer: RefCell<Option<Gd<CanvasLayer>>>,
    video: RefCell<Option<Gd<TextureRect>>>,
    aspect: Cell<f32>,
    /// The viewport's canvas cull mask and `disable_3d` before Focus Mode changed them; `None`
    /// while the video is not shown.
    culled: Cell<Option<(u32, bool)>>,
}

impl VideoFocus {
    pub fn new(host: Gd<Node>) -> Self {
        Self {
            host,
            player: RefCell::new(None),
            layer: RefCell::new(None),
            video: RefCell::new(None),
            aspect: Cell::new(DEFAULT_ASPECT),
            culled: Cell::new(None),
        }
    }

    /// The scene runner reports a tap on a playing screen; the shell decides whether it opens.
    pub fn tapped(&self, player: Gd<DclVideoPlayer>) {
        let aspect = player
            .clone()
            .bind_mut()
            .get_backend_texture()
            .and_then(|texture| aspect_of(&texture))
            .unwrap_or(DEFAULT_ASPECT);
        *self.player.borrow_mut() = Some(player);
        self.aspect.set(aspect);
        globals::engine()
            .bind()
            .report_focus_mode(Some(FocusVideo { aspect }));
    }

    /// The `focus_mode` control: a rect in device pixels shows the video there, none ends it.
    pub fn control(&self, args: &VarDictionary) {
        let int = |key: &str| args.get(key).and_then(|v| v.try_to::<i64>().ok());
        match (int("x"), int("y"), int("w"), int("h")) {
            (Some(x), Some(y), Some(w), Some(h)) => self.place(Rect2::new(
                Vector2::new(x as f32, y as f32),
                Vector2::new(w as f32, h as f32),
            )),
            _ => self.close(),
        }
    }

    /// Every frame: follows the stream's texture and size, and ends Focus Mode when the screen goes
    /// away (its scene unloaded).
    pub fn process(&self) {
        let Some(player) = self.player.borrow().clone() else {
            return;
        };
        if !player.is_instance_valid() {
            self.close();
            globals::engine().bind().report_focus_mode(None);
            return;
        }
        let Some(mut video) = self.video.borrow().clone() else {
            return;
        };
        if self.culled.get().is_none() {
            return;
        }
        // ExoPlayer and AVPlayer keep one ExternalTexture after the first frame, so this rarely
        // assigns.
        let texture = player.clone().bind_mut().get_backend_texture();
        if texture != video.get_texture() {
            video.set_texture(texture.as_ref());
        }
        let Some(aspect) = texture.as_ref().and_then(aspect_of) else {
            return;
        };
        if (aspect - self.aspect.get()).abs() > 0.01 {
            self.aspect.set(aspect);
            globals::engine()
                .bind()
                .report_focus_mode(Some(FocusVideo { aspect }));
        }
    }

    /// Leaving the world ends Focus Mode with it; the core already told the shell.
    pub fn close(&self) {
        *self.player.borrow_mut() = None;
        if let Some(mut video) = self.video.borrow().clone() {
            video.set_texture(None::<&Gd<Texture2D>>);
        }
        if let Some(mut layer) = self.layer.borrow().clone() {
            layer.hide();
        }
        self.uncull_world();
    }

    fn place(&self, rect: Rect2) {
        if self.player.borrow().is_none() {
            return;
        }
        let (mut layer, mut video) = self.ensure_layer();
        let scale = api::device_pixels_to_viewport_units(1.0);
        video.set_position(rect.position * scale);
        video.set_size(rect.size * scale);
        layer.show();
        self.cull_world();
    }

    fn ensure_layer(&self) -> (Gd<CanvasLayer>, Gd<TextureRect>) {
        if let (Some(layer), Some(video)) =
            (self.layer.borrow().clone(), self.video.borrow().clone())
        {
            return (layer, video);
        }
        let mut layer = CanvasLayer::new_alloc();
        layer.set_layer(LAYER);
        self.host.clone().add_child(&layer);
        let mut backdrop = ColorRect::new_alloc();
        backdrop.set_color(Color::BLACK);
        backdrop.set_anchors_and_offsets_preset(LayoutPreset::FULL_RECT);
        backdrop.set_mouse_filter(MouseFilter::STOP);
        backdrop.set_visibility_layer(FOCUS_CANVAS_LAYER);
        layer.add_child(&backdrop);
        let mut video = TextureRect::new_alloc();
        video.set_expand_mode(ExpandMode::IGNORE_SIZE);
        // Letterboxed, never cropped: slides and subtitles stay whole.
        video.set_stretch_mode(StretchMode::KEEP_ASPECT_CENTERED);
        video.set_mouse_filter(MouseFilter::IGNORE);
        video.set_visibility_layer(FOCUS_CANVAS_LAYER);
        layer.add_child(&video);
        *self.layer.borrow_mut() = Some(layer.clone());
        *self.video.borrow_mut() = Some(video.clone());
        (layer, video)
    }

    /// The world and its HUD stop drawing behind the video: the shell covers the rest anyway.
    fn cull_world(&self) {
        if self.culled.get().is_some() {
            return;
        }
        let Some(mut viewport) = self.host.get_viewport() else {
            return;
        };
        self.culled.set(Some((
            viewport.get_canvas_cull_mask(),
            viewport.is_3d_disabled(),
        )));
        viewport.set_canvas_cull_mask(FOCUS_CANVAS_LAYER);
        viewport.set_disable_3d(true);
        if let Some(world) = state::current() {
            world.ui_root.clone().set_visible(false);
        }
    }

    fn uncull_world(&self) {
        let Some((mask, disabled_3d)) = self.culled.take() else {
            return;
        };
        if let Some(mut viewport) = self.host.get_viewport() {
            viewport.set_canvas_cull_mask(mask);
            viewport.set_disable_3d(disabled_3d);
        }
        if let Some(world) = state::current() {
            world.ui_root.clone().set_visible(true);
        }
    }
}

/// The stream's width over height, once a real frame replaced the placeholder.
fn aspect_of(texture: &Gd<Texture2D>) -> Option<f32> {
    let (width, height) = (texture.get_width(), texture.get_height());
    (width > PLACEHOLDER_MAX_SIZE && height > PLACEHOLDER_MAX_SIZE)
        .then(|| width as f32 / height as f32)
}
