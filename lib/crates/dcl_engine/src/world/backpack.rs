//! Owns the single avatar preview the shell's screens draw through a hole.

use std::cell::{Cell, RefCell};
use std::future::Future;
use std::rc::Rc;

use godot::classes::control::{LayoutPreset, MouseFilter};
use godot::classes::sub_viewport::UpdateMode;
use godot::classes::texture_rect::{ExpandMode, StretchMode};
use godot::classes::{
    CanvasLayer, Control, DisplayServer, ImageTexture, Node, PackedScene, TextureRect,
};
use godot::prelude::*;

use super::backpack_still::Stills;
use super::state;
use crate::avatars::avatar::build::update_from_profile;
use crate::avatars::avatar::emote_load::async_play_emote_or_stash;
use crate::avatars::avatar_type::DclAvatarWireFormat;
use crate::avatars::dcl_user_profile::DclUserProfile;
use crate::avatars::emotes;
use crate::avatars::preview::{AvatarPreview, PreviewSpinner};
use crate::comms::profile::{SerializedProfile, UserProfile};
use crate::engine::local_task::{await_all, await_promise, next_frame};
use crate::fetcher::globals;

const PREVIEW_SCENE: &str = "res://src/ui/pages/backpack/avatar_preview.tscn";
/// In explorer mode only the preview is drawn by the main viewport (nameplates and other 2D layers
/// are culled); `disable_3d` stops the world render.
const OVERLAY_CANVAS_LAYER: u32 = 1 << 19;
/// Where the loading spinner sits when a look is replaced, as a fraction of the window's height
/// (Figma AVATAR_CREATE-Loading: its centre is at y 545 of the window that spans y 165 to 837).
const LOADING_LOOK_CENTRE: f32 = 0.5655;

pub struct Backpack {
    /// The node the preview's canvas layer hangs from.
    host: Gd<Node>,
    layer: RefCell<Option<Gd<CanvasLayer>>>,
    clipper: RefCell<Option<Gd<Control>>>,
    preview: RefCell<Option<Gd<AvatarPreview>>>,
    preview_rect_px: Cell<Option<Rect2>>,
    visible_px: Cell<i32>,
    canvas_cull_mask: Cell<u32>,
    preload_pending: Cell<bool>,
    try_on: RefCell<Option<(String, String)>>,
    try_on_request: Cell<u64>,
    applying: Cell<bool>,
    pending_apply: RefCell<Option<(String, VarDictionary)>>,
    frozen: RefCell<Option<Gd<TextureRect>>>,
    spinner: RefCell<Option<Gd<PreviewSpinner>>>,
    shown: Cell<bool>,
    /// `open` is still bringing the player's look in: a still now would show the one before.
    opening: Cell<bool>,
    /// Bumped by `close`: an `open` still waiting must not show the preview after it.
    closes: Cell<u64>,
    /// The shell draws images of the preview (`Stills`) instead of the preview itself.
    stills: Stills,
    /// The card owns the preview until close, including while its avatar is loading.
    remote_profile: RefCell<Option<String>>,
}

impl Backpack {
    pub fn new(host: Gd<Node>) -> Self {
        Self {
            host,
            layer: RefCell::new(None),
            clipper: RefCell::new(None),
            preview: RefCell::new(None),
            preview_rect_px: Cell::new(None),
            visible_px: Cell::new(-1),
            canvas_cull_mask: Cell::new(0),
            preload_pending: Cell::new(false),
            try_on: RefCell::new(None),
            try_on_request: Cell::new(0),
            applying: Cell::new(false),
            pending_apply: RefCell::new(None),
            frozen: RefCell::new(None),
            spinner: RefCell::new(None),
            shown: Cell::new(false),
            opening: Cell::new(false),
            closes: Cell::new(0),
            stills: Stills::default(),
            remote_profile: RefCell::new(None),
        }
    }

    fn preview(&self) -> Option<Gd<AvatarPreview>> {
        self.preview.borrow().clone()
    }

    fn address() -> String {
        globals::player_identity()
            .bind()
            .get_address_str()
            .to_string()
    }

    /// Builds the avatar in a hidden preview, so the screen that shows it only has to place it.
    pub async fn preload(&self) {
        if self.preload_pending.get() || self.preview().is_some() {
            return;
        }
        self.preload_pending.set(true);
        let preview = self.ensure_preview();
        preview.clone().set_visible(false);
        set_update_mode(&preview, UpdateMode::DISABLED);
        let address = Self::address();
        if self.refresh_avatar().await && Self::address() == address {
            // The shell can dress the first look before it opens the preview.
            self.emit_avatar();
        }
        self.preload_pending.set(false);
    }

    // Snapshot at dispatch: a hide in the same command batch runs before spawn_local's first poll.
    pub fn open(self: &Rc<Self>, rect: Rect2, still: bool) -> impl Future<Output = ()> + 'static {
        let closes = self.closes.get();
        let me = self.clone();
        async move {
            if me.closes.get() == closes {
                me.open_now(rect, still).await;
            }
        }
    }

    async fn open_now(&self, rect: Rect2, still: bool) {
        let preview = self.ensure_preview();
        if self.shown.get() {
            // Two measurements can queue before the first open runs. Closing on a relayout
            // would discard the Passport address selected between them.
            if self.is_still() == still {
                self.place(rect);
                return;
            }
            self.close();
        }
        if still {
            self.stills.start();
        }
        self.opening.set(true);
        let closes = self.closes.get();
        // A look being dressed is what the screen shows, not the one it replaces.
        while self.applying.get() {
            next_frame().await;
            if self.closes.get() != closes {
                return;
            }
        }
        // The previous frame can belong to another account or to a closed Passport.
        self.set_avatar_visible(false);
        // Activate the overlay/world-hidden mode first, then keep the preview control off screen
        // while rendering two blank frames: this clears the stale SubViewport texture without
        // showing the world (or the previous avatar) in the hole for a frame.
        self.show_preview(&preview, true);
        self.clear_preview_control(&preview).await;
        if self.closes.get() != closes {
            return;
        }
        self.place(rect);
        while self.preload_pending.get() {
            next_frame().await;
            if self.closes.get() != closes {
                return;
            }
        }
        if self.closes.get() != closes {
            return;
        }
        let remote = self.remote_profile.borrow().clone();
        if let Some(address) = remote {
            self.load_remote(&address, false).await;
        } else if self.refresh_avatar().await
            && self.closes.get() == closes
            && self.remote_profile.borrow().is_none()
        {
            self.set_avatar_visible(true);
        }
        if self.closes.get() != closes {
            return;
        }
        self.reposition();
        self.emit_avatar();
        self.opening.set(false);
        self.request_still();
    }

    /// Hides the preview control while it renders blank frames with the overlay mode already
    /// active: the old SubViewport frame is cleared without ever showing the world or the
    /// previous avatar in the hole.
    async fn clear_preview_control(&self, preview: &Gd<AvatarPreview>) {
        let mut control = preview.clone();
        // Keep the control visible in the tree so its SubViewport actually renders, but fully
        // transparent so the stale frame never reaches the hole while it is replaced.
        control.set_visible(true);
        control.set_modulate(Color::from_rgba(1.0, 1.0, 1.0, 0.0));
        set_update_mode(preview, UpdateMode::WHEN_VISIBLE);
        next_frame().await;
        next_frame().await;
        control.set_modulate(Color::from_rgba(1.0, 1.0, 1.0, 1.0));
        let drawn = self.is_shown() && !self.stills.is_active();
        control.set_visible(drawn);
        set_update_mode(
            preview,
            if drawn {
                UpdateMode::WHEN_VISIBLE
            } else {
                UpdateMode::DISABLED
            },
        );
    }

    fn ensure_preview(&self) -> Gd<AvatarPreview> {
        if let Some(preview) = self.preview() {
            return preview;
        }
        let mut layer = CanvasLayer::new_alloc();
        layer.set_layer(1);
        self.host.clone().add_child(&layer);
        let mut preview = load::<PackedScene>(PREVIEW_SCENE).instantiate_as::<AvatarPreview>();
        {
            let mut p = preview.bind_mut();
            p.set_fit_avatar(true);
            // The shell draws the name itself: no plate over the avatar, not even for a frame.
            p.hide_name = true;
        }
        preview.set_stretch(true);
        // The preview keeps its size while a card covers part of it: the clipper cuts the drawing.
        let mut clipper = Control::new_alloc();
        clipper.set_anchors_and_offsets_preset(LayoutPreset::FULL_RECT);
        clipper.set_clip_contents(true);
        clipper.set_mouse_filter(MouseFilter::IGNORE);
        clipper.set_visibility_layer(OVERLAY_CANVAS_LAYER);
        layer.add_child(&clipper);
        clipper.add_child(&preview);
        preview.set_visibility_layer(OVERLAY_CANVAS_LAYER);
        *self.clipper.borrow_mut() = Some(clipper);
        *self.layer.borrow_mut() = Some(layer);
        *self.preview.borrow_mut() = Some(preview.clone());
        preview
    }

    pub fn is_shown(&self) -> bool {
        self.shown.get()
    }

    pub fn is_still(&self) -> bool {
        self.stills.is_active()
    }

    /// Drawn over the shell: the live preview, not the still one.
    fn is_drawn(&self) -> bool {
        self.preview().is_some_and(|p| p.is_visible())
    }

    /// A new still once the preview settles; an edit in flight asks again when it is done.
    fn request_still(&self) {
        if self.applying.get() || self.opening.get() || !self.shown.get() {
            return;
        }
        if let Some(preview) = self.preview() {
            self.stills.request(preview);
        }
    }

    /// RN reports device pixels; Godot positions UI in its scaled viewport units.
    pub fn place(&self, rect: Rect2) {
        self.preview_rect_px.set(Some(rect));
        self.reposition();
    }

    // Reparenting the render view can change Godot's scale after React has reported its final rect.
    pub fn reposition(&self) {
        let Some(rect) = self.preview_rect_px.get() else {
            return;
        };
        let Some(mut preview) = self.preview() else {
            return;
        };
        preview.set_anchors_preset(LayoutPreset::TOP_LEFT);
        let Some(scale) = self.viewport_scale() else {
            return;
        };
        let placed = super::preview_place::placement(preview.get_size(), rect, scale);
        preview.set_position(placed.position);
        // A size the shell already asked for is left alone: the resize reallocates the render
        // target and refits the camera for nothing.
        if let Some(size) = placed.size {
            preview.set_size(size);
        }
        self.clip_bottom(self.visible_px.get());
    }

    fn viewport_scale(&self) -> Option<f32> {
        let width = DisplayServer::singleton().window_get_size().x;
        let units = self.host.get_viewport()?.get_visible_rect().size.x;
        (width > 0 && units > 0.0).then(|| units / width as f32)
    }

    /// How much of the window the drawer leaves visible, in device pixels: a focused category is
    /// framed inside that strip. The window itself is never cut nor resized.
    pub fn clip_bottom(&self, visible: i32) {
        self.visible_px.set(visible);
        let Some(mut preview) = self.preview() else {
            return;
        };
        let symmetric = visible == -2;
        preview.bind_mut().set_symmetric_margins(symmetric);
        if symmetric || visible < 0 {
            preview.bind_mut().set_visible_height(-1.0);
            return;
        }
        let Some(scale) = self.viewport_scale() else {
            return;
        };
        preview
            .bind_mut()
            .set_visible_height(visible as f32 * scale);
    }

    /// Drops the preview and its avatar when the account logs out; the next session starts clean.
    pub fn reset(&self) {
        self.close();
        self.thaw();
        self.set_avatar_visible(false);
        if let Some(mut preview) = self.preview() {
            preview.bind_mut().reset_avatar_rotation();
        }
    }

    pub fn close(&self) {
        self.closes.set(self.closes.get() + 1);
        self.opening.set(false);
        if self.try_on.borrow_mut().take().is_some() {
            self.thaw();
        }
        self.preview_rect_px.set(None);
        if self.remote_profile.borrow_mut().take().is_some() {
            self.thaw();
            self.set_avatar_visible(true);
        }
        self.clip_bottom(-1);
        if let Some(preview) = self.preview() {
            self.show_preview(&preview, false);
        }
        self.stills.stop();
    }

    /// Renders the avatar the core computed. The core already holds it, so the engine reports back
    /// only when it ended up with something else (it forces defaults for missing categories).
    /// One edit at a time: builds overlapping on the same loader drop the wearables still
    /// downloading, so a burst of edits waits for the one in flight and only the last one runs.
    pub async fn apply_avatar(&self, args: &VarDictionary) {
        let edit = (Self::address(), args.clone());
        if self.applying.replace(true) {
            *self.pending_apply.borrow_mut() = Some(edit);
            return;
        }
        self.try_on.borrow_mut().take();
        let mut next = Some(edit);
        while let Some((owner, args)) = next {
            if owner == Self::address() {
                self.apply_avatar_now(&args, &owner).await;
            }
            next = self.pending_apply.borrow_mut().take();
        }
        self.applying.set(false);
        self.request_still();
    }

    async fn apply_avatar_now(&self, args: &VarDictionary, owner: &str) {
        let replace = args
            .get("replace")
            .and_then(|v| v.try_to::<bool>().ok())
            .unwrap_or(false);
        let strings = |key: &str| {
            args.get(key)
                .and_then(|v| v.try_to::<PackedStringArray>().ok())
                .unwrap_or_default()
        };
        let text = |key: &str| args.get(key).map(|v| v.to_string()).unwrap_or_default();
        let color = |key: &str| Color::from_html(text(key).as_str()).unwrap_or(Color::WHITE);
        let wearables = strings("wearables");
        self.show_spinner(replace);
        if replace {
            self.set_avatar_visible(false);
        }
        let fetches = {
            let base_url = globals::realm().bind().get_profile_content_url();
            globals::content_provider()
                .bind_mut()
                .fetch_wearables(wearables.to_var_array(), base_url)
        };
        await_all(fetches.iter_shared().collect()).await;
        if Self::address() != owner {
            self.thaw();
            return;
        }
        if !replace {
            self.freeze();
        }
        // Written right before the build, with no wait in between: the saved profile replaces the
        // identity's avatar when it arrives, and a look written earlier would be lost to it.
        let mut avatar = globals::player_identity().bind().get_mutable_avatar();
        {
            let mut avatar = avatar.bind_mut();
            avatar.set_body_shape(text("body_shape").as_str().into());
            avatar.set_wearables(wearables.clone());
            avatar.set_emotes(strings("emotes"));
            avatar.set_skin_color(color("skin"));
            avatar.set_hair_color(color("hair"));
            avatar.set_eyes_color(color("eyes"));
        }
        self.refresh_avatar().await;
        next_frame().await;
        self.thaw();
        if Self::address() != owner {
            return;
        }
        globals::player_identity()
            .bind_mut()
            .finish_avatar_edit(avatar.clone());
        if replace && self.remote_profile.borrow().is_none() {
            self.set_avatar_visible(true);
        }
        if !same_wearables(
            &string_list(&avatar.bind().get_wearables()),
            &string_list(&wearables),
        ) {
            self.emit_avatar();
        }
    }

    /// Makes the profile the core saved the player's own: the in-world avatar, comms and the
    /// core follow the identity's `profile_changed`.
    pub fn commit_avatar(&self, content: &str) {
        let content = match serde_json::from_str::<SerializedProfile>(content) {
            Ok(content) => content,
            Err(error) => {
                tracing::error!("backpack: saved profile not readable: {error}");
                return;
            }
        };
        let mut identity = globals::player_identity();
        let base_url = identity
            .bind()
            .get_profile_or_null()
            .map(|profile| profile.bind().inner.base_url.clone())
            .unwrap_or_else(|| {
                let realm = globals::realm();
                let content_url = realm.bind().get_profile_content_url();
                format!("{content_url}contents/")
            });
        let profile = UserProfile {
            version: content.version as u32,
            content,
            base_url,
        };
        identity
            .bind_mut()
            .set_profile(DclUserProfile::from_gd(profile));
    }

    /// The shell frames the still image itself, so only the live preview moves its camera.
    pub fn focus_camera(&self, target: &str) {
        if self.stills.is_active() {
            return;
        }
        let Some(mut preview) = self.preview() else {
            return;
        };
        let category = match target {
            "head" => "hair",
            "torso" => "upper_body",
            "legs" => "lower_body",
            "feet" => "feet",
            "hands" => "hands",
            _ => "",
        };
        preview.bind_mut().focus_camera_on(category.into(), false);
    }

    pub fn play_emote(&self, urn: &str) {
        if self.stills.is_active() {
            return;
        }
        let Some(preview) = self.preview() else {
            return;
        };
        let Some(avatar) = preview.bind().avatar.clone() else {
            return;
        };
        let id = if emotes::is_base_emote_urn(urn) {
            emotes::base_emote_id(urn).to_string()
        } else {
            urn.to_string()
        };
        crate::engine::local_task::spawn_local(async_play_emote_or_stash(avatar, id, -1, -1));
    }

    pub fn stop_emote(&self) {
        let Some(preview) = self.preview() else {
            return;
        };
        let Some(mut avatar) = preview.bind().avatar.clone() else {
            return;
        };
        avatar.bind_mut().stop_emote();
    }

    /// Draws the player's look with `urn` in place of the wearable of its category, on the preview
    /// only: the identity keeps the real look, so nothing saves it. Empty `urn` draws the real look.
    pub async fn preview_wearable(&self, urn: &str) {
        let Some(preview) = self.preview() else {
            return;
        };
        let Some(preview_avatar) = preview.bind().avatar.clone() else {
            return;
        };
        let owner = Self::address();
        let request = self.try_on_request.get() + 1;
        self.try_on_request.set(request);
        *self.try_on.borrow_mut() = (!urn.is_empty()).then(|| (owner.clone(), urn.to_owned()));
        if urn.is_empty() {
            self.thaw();
            self.refresh_avatar().await;
            self.request_still();
            return;
        }
        let (profile, look) = {
            let identity = globals::player_identity();
            let identity = identity.bind();
            let look = identity.get_mutable_avatar().bind().inner.clone();
            (identity.get_mutable_profile().bind().duplicated(), look)
        };
        let worn = string_list(
            &DclAvatarWireFormat::from_gd(look.clone())
                .bind()
                .get_wearables(),
        );
        let fetches = {
            let base_url = globals::realm().bind().get_profile_content_url();
            let mut urns = worn.clone();
            urns.push(urn.to_string());
            let urns: PackedStringArray = urns.iter().map(GString::from).collect();
            globals::content_provider()
                .bind_mut()
                .fetch_wearables(urns.to_var_array(), base_url)
        };
        self.show_spinner(false);
        await_all(fetches.iter_shared().collect()).await;
        if self.try_on_request.get() != request
            || self.try_on.borrow().is_none()
            || owner != Self::address()
        {
            return;
        }
        let category_of = |id: &str| {
            globals::content_provider()
                .bind_mut()
                .get_wearable(id.into())
                .map(|item| item.bind().get_category().to_string())
        };
        let Some(category) = category_of(urn) else {
            self.try_on.borrow_mut().take();
            self.thaw();
            return;
        };
        let mut wearables: PackedStringArray = worn
            .iter()
            .filter(|id| category_of(id).as_deref() != Some(category.as_str()))
            .map(GString::from)
            .collect();
        wearables.push(urn);
        let mut look = DclAvatarWireFormat::from_gd(look);
        look.bind_mut().set_wearables(wearables);
        let mut profile = profile;
        profile.bind_mut().set_avatar(look);
        self.freeze();
        update_from_profile(preview_avatar, profile, None).await;
        next_frame().await;
        self.thaw();
        self.request_still();
    }

    pub async fn set_profile_name(&self, name: &str) {
        let mut profile = globals::player_identity().bind().get_mutable_profile();
        profile.bind_mut().set_name(name.into());
        if self.preview().is_some() {
            self.refresh_avatar().await;
        }
    }

    fn show_preview(&self, preview: &Gd<AvatarPreview>, on: bool) {
        self.shown.set(on);
        let mut preview = preview.clone();
        // A still preview stays off the screen; the world below stops rendering in both modes, since
        // nothing of it shows under the Backpack.
        let drawn = on && !self.stills.is_active();
        preview.set_visible(drawn);
        set_update_mode(
            &preview,
            if drawn {
                UpdateMode::WHEN_VISIBLE
            } else {
                UpdateMode::DISABLED
            },
        );
        let world = state::current();
        // While the preview shows, the avatar draws over the shell's content: the host puts the
        // Godot surface above the shell's view, and in explorer mode the root is transparent too.
        if let (Some(world), Some(mut viewport)) = (&world, self.host.get_viewport()) {
            viewport.set_transparent_background(drawn);
            viewport.set_disable_3d(on);
            let culling = viewport.get_canvas_cull_mask() == OVERLAY_CANVAS_LAYER;
            if on && !culling {
                self.canvas_cull_mask.set(viewport.get_canvas_cull_mask());
                viewport.set_canvas_cull_mask(OVERLAY_CANVAS_LAYER);
            } else if !on && culling {
                viewport.set_canvas_cull_mask(self.canvas_cull_mask.get());
            }
            world.ui_root.clone().set_visible(!on);
            if !on {
                // Hiding it took the focus away, and a world tap only opens a profile while the
                // world's UI has it: without this the first avatar clicked after closing a card
                // was ignored until something else grabbed the focus.
                crate::godot_classes::dcl_global::DclGlobal::explorer_grab_focus();
            }
        }
    }

    /// The account's profile landed or changed: a preview showing the owner's own avatar is rebuilt
    /// for the new look, and a card showing someone else is left alone. Without this the preview
    /// kept the previous account's avatar until the screen was opened again.
    pub async fn on_identity_changed(&self) {
        if self.remote_profile.borrow().is_some() || self.applying.get() {
            return;
        }
        if !self.is_shown() {
            // Avatar Create waits for the owner's look before opening the window. The profile
            // can arrive after preload has already finished without one.
            if self.preview().is_some() {
                self.emit_avatar();
            }
            return;
        }
        let tried = self.try_on.borrow().clone();
        if let Some((owner, urn)) = tried {
            if owner == Self::address() {
                self.preview_wearable(&urn).await;
                return;
            }
            self.try_on.borrow_mut().take();
        }
        if self.refresh_avatar().await && self.is_shown() && self.remote_profile.borrow().is_none()
        {
            self.set_avatar_visible(true);
            self.emit_avatar();
            self.request_still();
        }
    }

    /// Rebuilds the preview's avatar from the mutable profile; false when there is nothing to show.
    async fn refresh_avatar(&self) -> bool {
        let identity = globals::player_identity();
        let (mut profile, avatar) = {
            let identity = identity.bind();
            // The initial mutable profile is a factory look, not the connected wallet's.
            if !identity.has_current_profile() {
                return false;
            }
            (
                identity.get_mutable_profile(),
                identity.get_mutable_avatar(),
            )
        };
        let Some(preview) = self.preview() else {
            return false;
        };
        let Some(preview_avatar) = preview.bind().avatar.clone() else {
            return false;
        };
        profile.bind_mut().set_avatar(avatar);
        // The face the shell shows comes from this avatar (ADR-290: no snapshot is deployed).
        crate::app::snapshot::request_face(profile.clone());
        update_from_profile(preview_avatar, profile, None).await;
        true
    }

    pub async fn show_profile(&self, address: &str) {
        let remote = (!address.is_empty()).then(|| address.to_string());
        if self.remote_profile.replace(remote.clone()) == remote {
            return;
        }
        if remote.is_some() {
            if let Some(mut preview) = self.preview() {
                preview.bind_mut().reset_avatar_rotation();
            }
        }
        if self.try_on.borrow_mut().take().is_some() {
            self.thaw();
        }
        // If the window is not ready, open() will load the requested address after preload.
        if !self.is_shown() || self.preload_pending.get() {
            return;
        }
        if let Some(address) = remote {
            self.load_remote(&address, true).await;
        } else {
            self.thaw();
            self.set_avatar_visible(false);
            if self.refresh_avatar().await && self.remote_profile.borrow().is_none() {
                self.set_avatar_visible(true);
                self.emit_avatar();
            }
        }
    }

    async fn load_remote(&self, address: &str, clear_frame: bool) {
        self.set_avatar_visible(false);
        if clear_frame && self.is_drawn() {
            if let Some(preview) = self.preview() {
                self.clear_preview_control(&preview).await;
            }
            if !self.is_shown() || self.remote_profile.borrow().as_deref() != Some(address) {
                return;
            }
        }
        self.show_spinner(false);
        let promise = globals::content_provider()
            .bind_mut()
            .fetch_profile(address.into());
        let fetched = await_promise(promise).await;
        if self.remote_profile.borrow().as_deref() != Some(address) {
            return;
        }
        let Ok(profile) = fetched.try_to::<Gd<DclUserProfile>>() else {
            self.thaw();
            tracing::warn!("Could not load the requested avatar preview");
            return;
        };
        let Some(avatar) = self.preview().and_then(|p| p.bind().avatar.clone()) else {
            return;
        };
        update_from_profile(avatar, profile, None).await;
        if self.remote_profile.borrow().as_deref() == Some(address) {
            self.thaw();
            self.set_avatar_visible(true);
            self.emit_avatar();
        }
    }

    /// The avatar is hidden while a new look assembles: a still of the old one stays up meanwhile.
    fn freeze(&self) {
        if let Some(mut old) = self.frozen.borrow_mut().take() {
            old.queue_free();
        }
        if !self.is_drawn() {
            return;
        }
        let Some(preview) = self.preview() else {
            return;
        };
        let Some(viewport) = preview.bind().subviewport.clone() else {
            return;
        };
        let Some(image) = viewport.get_texture().and_then(|t| t.get_image()) else {
            return;
        };
        let Some(texture) = ImageTexture::create_from_image(&image) else {
            return;
        };
        let mut still = TextureRect::new_alloc();
        still.set_texture(&texture);
        still.set_expand_mode(ExpandMode::IGNORE_SIZE);
        still.set_stretch_mode(StretchMode::SCALE);
        still.set_anchors_preset(LayoutPreset::FULL_RECT);
        still.set_mouse_filter(MouseFilter::IGNORE);
        still.set_visibility_layer(OVERLAY_CANVAS_LAYER);
        preview.clone().add_child(&still);
        *self.frozen.borrow_mut() = Some(still);
    }

    /// A ring over the avatar from the edit until the new look is drawn.
    fn show_spinner(&self, loading_look: bool) {
        if !self.is_drawn() || self.spinner.borrow().is_some() {
            return;
        }
        let Some(mut preview) = self.preview() else {
            return;
        };
        let mut spinner = PreviewSpinner::centred(if loading_look {
            LOADING_LOOK_CENTRE
        } else {
            0.5
        });
        spinner.set_visibility_layer(OVERLAY_CANVAS_LAYER);
        // Above the frozen frame of the look being replaced, which `freeze` adds later: the ring
        // has to read as in front of the avatar on every edit, not on the ones that add it last.
        spinner.set_z_index(1);
        preview.add_child(&spinner);
        *self.spinner.borrow_mut() = Some(spinner);
    }

    /// The avatar node of the preview, shown or not; the spinner and the stage stay.
    fn set_avatar_visible(&self, visible: bool) {
        let Some(preview) = self.preview() else {
            return;
        };
        let avatar = preview.bind().avatar.clone();
        if let Some(mut avatar) = avatar {
            avatar.set_visible(visible);
        }
    }

    fn thaw(&self) {
        if let Some(mut still) = self.frozen.borrow_mut().take() {
            if still.is_instance_valid() {
                still.queue_free();
            }
        }
        if let Some(mut spinner) = self.spinner.borrow_mut().take() {
            if spinner.is_instance_valid() {
                spinner.queue_free();
            }
        }
    }

    fn emit_avatar(&self) {
        let identity = globals::player_identity();
        if !identity.bind().has_current_profile() {
            return;
        }
        let avatar = identity.bind().get_mutable_avatar();
        let avatar = avatar.bind();
        let hex = |color: Color| format!("#{}", color.to_html_without_alpha());
        globals::engine().bind().report_avatar(
            avatar.get_body_shape(),
            avatar.get_wearables(),
            avatar.get_emotes(),
            hex(avatar.get_skin_color()).as_str().into(),
            hex(avatar.get_hair_color()).as_str().into(),
            hex(avatar.get_eyes_color()).as_str().into(),
        );
    }
}

fn set_update_mode(preview: &Gd<AvatarPreview>, mode: UpdateMode) {
    if let Some(mut viewport) = preview.bind().subviewport.clone() {
        viewport.set_update_mode(mode);
    }
}

fn string_list(array: &PackedStringArray) -> Vec<String> {
    array.as_slice().iter().map(|s| s.to_string()).collect()
}

/// Whether both lists hold the same wearables, in any order.
fn same_wearables(a: &[String], b: &[String]) -> bool {
    let (mut left, mut right) = (a.to_vec(), b.to_vec());
    left.sort();
    right.sort();
    left == right
}

#[godot::test::itest]
fn passport_relayout_keeps_the_requested_profile(ctx: &crate::framework::TestContext) {
    use futures_util::FutureExt;

    let backpack = std::rc::Rc::new(Backpack::new(ctx.scene_tree.clone()));
    let preview = AvatarPreview::new_alloc();
    *backpack.preview.borrow_mut() = Some(preview.clone());
    backpack.preload_pending.set(true);

    // Both measurements reached the host before either deferred open ran.
    let mut first = std::pin::pin!(backpack.open(Rect2::default(), false));
    let rect = Rect2::new(Vector2::ZERO, Vector2::new(180.0, 320.0));
    let second = backpack.open(rect, false);
    assert!(first.as_mut().now_or_never().is_none());
    backpack.show_profile("remote").now_or_never().unwrap();
    let placed = second.now_or_never();
    let remote = backpack.remote_profile.borrow().clone();
    let last_rect = backpack.preview_rect_px.get();
    backpack.close();
    preview.free();

    assert_eq!(remote.as_deref(), Some("remote"));
    assert_eq!(last_rect, Some(rect));
    assert!(placed.is_some());
    assert!(backpack.remote_profile.borrow().is_none());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn wearable_lists_compare_without_order() {
        assert!(same_wearables(
            &list(&["hat", "shirt"]),
            &list(&["shirt", "hat"])
        ));
        assert!(!same_wearables(&list(&["hat", "shirt"]), &list(&["shirt"])));
    }
}
