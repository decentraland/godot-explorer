//! One full-body image of the preview's avatar at a fixed framing, plus where its head is in it:
//! the shell frames that image itself (window size, sheet, the FACE zoom), so the framing never
//! depends on the window.

use godot::classes::image::Format;
use godot::classes::sub_viewport::UpdateMode;
use godot::classes::Image;
use godot::prelude::*;

use super::AvatarPreview;
use crate::engine::local_task::next_frame;

/// Pixels the image has, portrait 1:2: the FACE zoom upscales its head about 2x on a phone.
pub const FULL_BODY_SIZE: Vector2i = Vector2i::new(1536, 3072);
/// Room below the feet and above the head (for hair and hats), as fractions of the body's height.
const MARGIN_BELOW: f32 = 0.05;
const ROOM_ABOVE: f32 = 0.2;
/// Frames between enabling the viewport and reading it; a blank read waits this long again.
const RENDER_FRAMES: usize = 5;
const BLANK_RETRIES: usize = 4;

pub struct FullBody {
    pub image: Gd<Image>,
    /// The head (hair and hats included) in the image, normalised to 0..1.
    pub head: Rect2,
}

/// `None` when the preview is freed, the avatar has no visible meshes, or every read came back
/// blank (the avatar was not drawn yet).
pub async fn capture(preview: Gd<AvatarPreview>) -> Option<FullBody> {
    let saved = frame_avatar(preview.clone())?;
    let mut viewport = preview.bind().subviewport.clone()?;
    viewport.set_update_mode(UpdateMode::ALWAYS);
    let mut result = None;
    for _ in 0..=BLANK_RETRIES {
        for _ in 0..RENDER_FRAMES {
            next_frame().await;
            if !preview.is_instance_valid() {
                return None;
            }
        }
        let Some(image) = viewport.get_texture().and_then(|t| t.get_image()) else {
            continue;
        };
        if !is_blank(&image) {
            result = Some(image);
            break;
        }
    }
    let head = head_rect(&preview);
    if viewport.is_instance_valid() {
        viewport.set_update_mode(UpdateMode::DISABLED);
    }
    restore(preview, saved);
    Some(FullBody {
        image: result?,
        head: head?,
    })
}

struct Saved {
    stretch: bool,
    size: Vector2,
    center_y: f32,
    camera_size: f32,
}

/// Sizes the viewport to `FULL_BODY_SIZE` and points the camera at the avatar, facing it. Framed
/// by the base body, not the wearables: every look of one avatar is drawn at the same scale.
fn frame_avatar(mut preview: Gd<AvatarPreview>) -> Option<Saved> {
    let mut this = preview.bind_mut();
    let aabbs = this.compute_avatar_aabbs();
    let body = aabbs
        .get("body_base")
        .or_else(|| aabbs.get("overall"))
        .copied()?;
    let transform = this.avatar_transform();
    let mut center = this.camera_center.clone()?;
    let mut camera = this.camera_3d.clone()?;
    let mut viewport = this.subviewport.clone()?;
    let saved = Saved {
        stretch: this.base().is_stretch_enabled(),
        size: this.base().get_size(),
        center_y: center.get_position().y,
        camera_size: camera.get_size(),
    };
    this.lerp_paused = true;
    if let Some(avatar) = this.avatar.as_mut() {
        let mut rotation = avatar.get_rotation();
        rotation.y = 0.0;
        avatar.set_rotation(rotation);
    }
    let world = transform * body;
    let aspect = FULL_BODY_SIZE.x as f32 / FULL_BODY_SIZE.y as f32;
    let bottom = world.position.y - MARGIN_BELOW * world.size.y;
    let top = world.position.y + world.size.y * (1.0 + ROOM_ABOVE);
    let height = (top - bottom).max(world.size.x / aspect);
    let mut position = center.get_position();
    position.y = (top + bottom) / 2.0;
    center.set_position(position);
    camera.set_size(height);
    let size = Vector2::new(FULL_BODY_SIZE.x as f32, FULL_BODY_SIZE.y as f32);
    this.base_mut().set_stretch(false);
    this.base_mut().set_size(size);
    viewport.set_size(FULL_BODY_SIZE);
    Some(saved)
}

fn restore(mut preview: Gd<AvatarPreview>, saved: Saved) {
    if !preview.is_instance_valid() {
        return;
    }
    let mut this = preview.bind_mut();
    if let Some(mut center) = this.camera_center.clone() {
        let mut position = center.get_position();
        position.y = saved.center_y;
        center.set_position(position);
    }
    if let Some(mut camera) = this.camera_3d.clone() {
        camera.set_size(saved.camera_size);
    }
    this.base_mut().set_stretch(saved.stretch);
    this.base_mut().set_size(saved.size);
    this.lerp_paused = false;
}

/// The head box projected through the capture camera, while the viewport still has the image's size.
fn head_rect(preview: &Gd<AvatarPreview>) -> Option<Rect2> {
    if !preview.is_instance_valid() {
        return None;
    }
    let this = preview.bind();
    let aabbs = this.compute_avatar_aabbs();
    let head = aabbs
        .get("head")
        .or_else(|| aabbs.get("head_base"))
        .copied()?;
    let world = this.avatar_transform() * head;
    let camera = this.camera_3d.clone()?;
    let full = Vector2::new(FULL_BODY_SIZE.x as f32, FULL_BODY_SIZE.y as f32);
    let (lo, hi) = (world.position, world.position + world.size);
    let corner = |i: usize| {
        Vector3::new(
            if i & 1 == 0 { lo.x } else { hi.x },
            if i & 2 == 0 { lo.y } else { hi.y },
            if i & 4 == 0 { lo.z } else { hi.z },
        )
    };
    let mut points = (0..8).map(|i| camera.unproject_position(corner(i)) / full);
    let first = points.next()?;
    let (min, max) = points.fold((first, first), |(lo, hi), p| {
        (lo.coord_min(p), hi.coord_max(p))
    });
    Some(Rect2::new(min, max - min))
}

/// True when no pixel has any coverage: the viewport was read before it drew the avatar.
fn is_blank(image: &Gd<Image>) -> bool {
    let mut image = image.clone();
    if image.get_format() != Format::RGBA8 {
        image.convert(Format::RGBA8);
    }
    let data = image.get_data();
    // Every 97th pixel's alpha: enough to find an avatar, cheap on a 4.7 MP image.
    !data
        .as_slice()
        .iter()
        .skip(3)
        .step_by(4 * 97)
        .any(|&a| a > 0)
}
