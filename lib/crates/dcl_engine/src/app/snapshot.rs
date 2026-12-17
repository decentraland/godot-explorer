//! Local profile snapshots (ADR-290): rendered here for immediate display and stored in the local
//! content folder, never uploaded. The profile-images service makes them for everyone else.

use godot::classes::{INode, Image, PackedScene};
use godot::prelude::*;

use crate::avatars::avatar::build::update_from_profile;
use crate::avatars::avatar_type::DclAvatarWireFormat;
use crate::avatars::dcl_user_profile::DclUserProfile;
use crate::avatars::preview::AvatarPreview;
use crate::engine::local_task::{await_promise, next_frame, spawn_local};
use crate::fetcher::globals;
use crate::godot_classes::dcl_hashing::hash_v1;

const AVATAR_PREVIEW_SCENE: &str = "res://src/ui/pages/backpack/avatar_preview.tscn";
const FACE_SIZE: Vector2i = Vector2i::new(256, 256);
const FACE_ORTHO_SIZE: f32 = 0.55;
/// Frames spent waiting for the look to be drawn into the off-screen preview.
const CAPTURE_ATTEMPTS: u32 = 40;

/// Whether the capture is a face and not a blank frame: an empty one is transparent everywhere, and
/// a single stray pixel is not a look either. The head covers a good part of the frame, so a floor
/// on how many samples are opaque rejects both.
fn has_content(image: Gd<Image>) -> bool {
    let size = image.get_size();
    if size.x <= 0 || size.y <= 0 {
        return false;
    }
    let steps = 32;
    let mut opaque = 0;
    for row in 0..steps {
        for column in 0..steps {
            let x = size.x * column / steps;
            let y = size.y * row / steps;
            if image.get_pixel(x, y).a > 0.15 {
                opaque += 1;
            }
        }
    }
    opaque * 100 >= steps * steps * 5
}

/// A Node (child of the world root), not a RefCounted: the off-screen preview it renders is its own
/// child, so the preview cannot outlive it and the engine drops this task with the node.
#[derive(GodotClass)]
#[class(base=Node, init)]
pub struct Snapshot {
    base: Base<Node>,
    /// The look waiting for the one on screen to finish, so one render runs at a time.
    pending: Option<Gd<DclUserProfile>>,
    busy: bool,
}

#[godot_api]
impl INode for Snapshot {}

/// Renders the owner's face from `profile` and hands the PNG to the shell.
///
/// One render at a time and the latest look wins: a full render per request ran several off-screen
/// previews at once, and the one that happened to finish last decided the picture — including the
/// previous account's, after logging into another one.
pub(crate) fn request_face(profile: Gd<DclUserProfile>) {
    let Some(mut node) = globals::snapshot() else {
        return;
    };
    node.bind_mut().pending = Some(profile);
    if node.bind().busy {
        return;
    }
    node.bind_mut().busy = true;
    let mut this = node.clone();
    spawn_local(async move {
        while this.is_instance_valid() {
            let next = this.bind_mut().pending.take();
            let Some(profile) = next else {
                // Idle again in the same step that found nothing waiting, so no request lands
                // between the two.
                this.bind_mut().busy = false;
                return;
            };
            let avatar = profile.bind().get_avatar();
            generate(this.clone(), avatar, profile).await;
        }
    });
}

#[godot_api]
impl Snapshot {
    #[signal]
    pub fn snapshot_generated(face_image: Gd<Image>);
}

async fn generate(
    mut this: Gd<Snapshot>,
    mut wire: Gd<DclAvatarWireFormat>,
    profile: Gd<DclUserProfile>,
) {
    let Some(mut preview) = godot::tools::load::<PackedScene>(AVATAR_PREVIEW_SCENE)
        .instantiate()
        .and_then(|n| n.try_cast::<AvatarPreview>().ok())
    else {
        godot_error!("Snapshot: {AVATAR_PREVIEW_SCENE} is not an AvatarPreview");
        return;
    };
    {
        let mut p = preview.bind_mut();
        p.hide_name = true;
        p.can_move = false;
    }
    // Parented here and placed off-screen.
    this.add_child(&preview);
    if let Some(viewport) = this.get_viewport() {
        preview.set_position(viewport.get_visible_rect().size);
    }
    let Some(avatar) = preview.bind().get_avatar() else {
        preview.queue_free();
        return;
    };
    let owner = profile.bind().get_ethereum_address().to_string();
    update_from_profile(avatar, profile, None).await;
    // The capture reads the viewport, which has to have drawn the look: until the models are on
    // screen the PNG is empty, and the shell shows a blank circle for it. Retried for a while
    // rather than reported: a blank face is worse than a late one.
    let mut face = None;
    for _ in 0..CAPTURE_ATTEMPTS {
        next_frame().await;
        if !this.is_instance_valid() {
            return;
        }
        let capture =
            preview
                .bind_mut()
                .async_get_viewport_image(true, FACE_SIZE, FACE_ORTHO_SIZE, 1);
        let result = await_promise(capture).await;
        let Ok(image) = result.try_to::<Gd<Image>>() else {
            godot_error!("Snapshot: the face capture failed");
            preview.queue_free();
            return;
        };
        if has_content(image.clone()) {
            face = Some(image);
            break;
        }
    }
    let Some(face) = face else {
        godot_warn!("Snapshot: the face came out blank");
        preview.queue_free();
        return;
    };
    if !this.is_instance_valid() {
        return;
    }
    if this.bind().pending.is_some()
        || !owner.eq_ignore_ascii_case(
            &globals::player_identity()
                .bind()
                .get_address_str()
                .to_string(),
        )
    {
        preview.queue_free();
        return;
    }
    let bytes = face.save_png_to_buffer();
    let hash = hash_v1(bytes.as_slice());
    // The shell draws the picture itself: user:// writes are not reliable under the embedded host.
    let png = bytes.as_slice();
    let uri = format!(
        "data:image/png;base64,{}",
        base64::Engine::encode(&base64::engine::general_purpose::STANDARD, png)
    );
    globals::engine()
        .bind()
        .report_face_snapshot(uri.as_str().into());
    let stored = globals::content_provider()
        .bind_mut()
        .store_file(hash.as_str().into(), bytes);
    await_promise(stored).await;
    if !this.is_instance_valid() {
        return;
    }
    wire.bind_mut()
        .set_snapshots(hash.as_str().into(), "".into());
    preview.queue_free();
    this.signals().snapshot_generated().emit(&face);
}
