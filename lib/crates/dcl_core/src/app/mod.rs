//! The app state machine (D-2): the one place that knows whether the user is signing in, in a menu,
//! previewing an avatar, loading or inside a world. The shell renders `State`; the engine executes
//! the `EngineCommand`s this module emits. No I/O here, so every transition is unit-testable.

mod control;
mod policy;
mod shared;
mod types;

#[cfg(test)]
mod tests;

use std::collections::HashSet;
use std::sync::Arc;

use rand::{rngs::StdRng, SeedableRng};

use crate::avatar::{self, item_urn, Catalog, TokenUrns};

pub use control::{
    AvatarState, CameraFocus, CameraMode, ChatLine, ChatProfile, ColorTarget, Control, FocusVideo,
    HudInsets, HudSnapshot, LoadingDetail, NearbyPlayer, UiState, Vec3,
};
pub use policy::EngineStartPolicy;
pub use shared::{CommandQueue, HostEvents};
pub use types::{
    AppError, AppEvents, AvatarStill, Destination, DisconnectReason, EngineCommand, EngineEvent,
    EngineNotice, EngineSink, EntryRefusal, Parcel, Rect, SignInMethod, SignInStep, State,
};

pub struct App {
    state: State,
    events: Arc<dyn AppEvents>,
    engine: Option<Arc<dyn EngineSink>>,
    /// Commands issued while no engine is attached; flushed in order on attach.
    queued: Vec<EngineCommand>,
    /// Links routed before the engine attached; sent ahead of `queued`, and they never start it.
    pending_links: Vec<EngineCommand>,
    engine_requested: bool,
    policy: EngineStartPolicy,
    rendering_sent: Option<bool>,
    avatar: Option<AvatarState>,
    last_hud: Option<HudSnapshot>,
    /// The remote players of the current world, as the engine last reported them.
    nearby: Vec<NearbyPlayer>,
    /// Who the signed-in user blocked or was blocked by; the engine gets it whenever it attaches.
    blocked: Vec<String>,
    chat_mutes: HashSet<String>,
    /// The preview is shown over a running world (the in-world backpack), not as a state of its own.
    overlay: bool,
    /// The shown preview is still images the shell draws, so the engine surface stays behind it.
    preview_still: bool,
    /// What `avatar_preview_mode` last told the host.
    surface_on_top: bool,
    /// A shell page covers the whole world (`Control::WorldCovered`).
    world_covered: bool,
    /// The video the shell shows in Focus Mode.
    focus: Option<FocusVideo>,
    catalog: Catalog,
    /// Token URNs of the collectibles the engine reported worn; the avatar keeps item URNs.
    worn_tokens: TokenUrns,
    rng: StdRng,
}

impl App {
    pub fn new(events: Arc<dyn AppEvents>) -> Self {
        Self {
            state: State::Booting,
            events,
            engine: None,
            queued: Vec::new(),
            pending_links: Vec::new(),
            engine_requested: false,
            policy: EngineStartPolicy::default(),
            rendering_sent: None,
            avatar: None,
            last_hud: None,
            nearby: Vec::new(),
            blocked: Vec::new(),
            chat_mutes: HashSet::new(),
            overlay: false,
            preview_still: false,
            surface_on_top: false,
            world_covered: false,
            focus: None,
            catalog: Catalog::default(),
            worn_tokens: TokenUrns::new(),
            rng: StdRng::from_entropy(),
        }
    }

    pub fn state(&self) -> &State {
        &self.state
    }

    /// The equipped avatar as the engine last reported it.
    pub fn avatar(&self) -> Option<&AvatarState> {
        self.avatar.as_ref()
    }

    /// The engine's latest report of this world entry; `None` until the first one arrives.
    pub fn last_hud(&self) -> Option<&HudSnapshot> {
        self.last_hud.as_ref()
    }

    pub fn nearby(&self) -> &[NearbyPlayer] {
        &self.nearby
    }

    /// Hands the blocked addresses to the engine, now or when it attaches; never starts it.
    pub fn set_blocked(&mut self, addresses: Vec<String>) {
        let mut addresses: Vec<String> = addresses.iter().map(|a| a.to_lowercase()).collect();
        addresses.sort();
        addresses.dedup();
        if self.blocked == addresses {
            return;
        }
        self.blocked = addresses;
        if let Some(engine) = &self.engine {
            engine.send(EngineCommand::SetBlocked(self.blocked.clone()));
        }
    }

    pub fn set_chat_mutes(&mut self, addresses: Vec<String>) {
        self.chat_mutes = addresses
            .into_iter()
            .map(|a| a.to_ascii_lowercase())
            .collect();
    }

    pub fn chat_muted(&self, address: &str) -> bool {
        self.chat_mutes.contains(&address.to_ascii_lowercase())
    }

    /// The connection monitor saw the network come back.
    pub fn connection_restored(&mut self) {
        if let (Some(engine), true) = (&self.engine, self.state.in_world_flow()) {
            engine.send(EngineCommand::RetryFailedDownloads);
        }
    }

    fn clear_nearby(&mut self) {
        if !self.nearby.is_empty() {
            self.nearby.clear();
            self.events.nearby(&[]);
        }
    }

    /// The wearables the avatar edits resolve against; set once the shell loaded them.
    pub fn set_catalog(&mut self, catalog: Catalog) {
        self.catalog = catalog;
    }

    pub fn catalog(&self) -> &Catalog {
        &self.catalog
    }

    pub fn catalog_mut(&mut self) -> &mut Catalog {
        &mut self.catalog
    }

    /// The token URN to deploy for each collectible, by lowercase item URN.
    pub fn avatar_tokens(&self) -> TokenUrns {
        let mut tokens = self.worn_tokens.clone();
        tokens.extend(self.catalog.tokens().clone());
        tokens
    }

    /// The engine takes the saved profile (JSON content) as the player's own.
    pub fn commit_avatar(&mut self, profile: String) {
        self.send(EngineCommand::CommitAvatar(profile));
    }

    /// Item URNs in place of token URNs, so the avatar compares with the catalog; the tokens are
    /// kept for the next deploy.
    fn with_item_urns(&mut self, mut avatar: AvatarState) -> AvatarState {
        for urn in avatar.wearables.iter_mut().chain(avatar.emotes.iter_mut()) {
            let item = item_urn(urn).to_string();
            if item != *urn {
                self.worn_tokens
                    .insert(item.to_lowercase(), std::mem::take(urn));
                *urn = item;
            }
        }
        avatar
    }

    #[cfg(test)]
    fn seed_rng(&mut self, seed: u64) {
        self.rng = StdRng::seed_from_u64(seed);
    }

    /// Runs a shell command: avatar edits are computed here and the result goes to the engine to
    /// render; the rest is forwarded, starting the engine if it is not up yet.
    pub fn control(&mut self, control: Control) {
        if let Control::WorldCovered { covered } = control {
            self.world_covered = covered;
            self.sync_rendering();
            // The engine mutes the scenes meanwhile; a covered menu never starts it.
            if let Some(engine) = &self.engine {
                engine.send(EngineCommand::Control(control));
            }
            return;
        }
        if let Control::FocusMode { rect } = control {
            match rect {
                None => self.focus = None,
                // A layout that lands after the screen went away must not bring the video back.
                Some(_) if self.focus.is_none() => return,
                Some(_) => {}
            }
        }
        let whole_look = matches!(control, Control::SetLook { .. });
        if let Some(edit) = self.edit_avatar(&control) {
            match edit {
                Ok(next) if self.avatar.as_ref() != Some(&next) => {
                    self.events.avatar_changed(&next);
                    self.avatar = Some(next.clone());
                    self.send(if whole_look {
                        EngineCommand::ApplyLook(next)
                    } else {
                        EngineCommand::ApplyAvatar(next)
                    });
                }
                Ok(_) => {}
                Err(error) => tracing::warn!("avatar edit ignored: {error}"),
            }
            return;
        }
        self.send(EngineCommand::Control(control));
    }

    /// `None` for a command that is not an avatar edit. An edit before the engine reported the
    /// avatar has nothing to start from and is ignored.
    fn edit_avatar(
        &mut self,
        control: &Control,
    ) -> Option<Result<AvatarState, avatar::AvatarError>> {
        let is_edit = matches!(
            control,
            Control::Equip { .. }
                | Control::Unequip { .. }
                | Control::SetBodyShape { .. }
                | Control::SetLook { .. }
                | Control::SetColor { .. }
                | Control::SetEmoteSlot { .. }
                | Control::RandomizeAvatar
        );
        if !is_edit {
            return None;
        }
        let Some(current) = self.avatar.clone() else {
            return Some(Err(avatar::AvatarError::NoAvatar));
        };
        Some(match control {
            Control::Equip { urn } => avatar::equip(&current, &self.catalog, urn),
            Control::Unequip { urn } => Ok(avatar::unequip(&current, &self.catalog, urn)),
            Control::SetBodyShape { urn } => avatar::set_body_shape(&current, &self.catalog, urn),
            Control::SetLook {
                body_shape,
                wearables,
                skin,
                hair,
                eyes,
            } => avatar::set_look(
                &current,
                &self.catalog,
                body_shape,
                wearables,
                skin,
                hair,
                eyes,
            ),
            Control::SetColor { target, color } => avatar::set_color(&current, *target, color),
            Control::SetEmoteSlot { slot, urn } => avatar::set_emote_slot(&current, *slot, urn),
            _ => avatar::randomize(&current, &self.catalog, &mut self.rng),
        })
    }

    pub fn engine_attached(&self) -> bool {
        self.engine.is_some()
    }

    /// `Booting` ends once the persisted session was looked up.
    pub fn finish_boot(&mut self, has_session: bool) -> Result<(), AppError> {
        self.expect(matches!(self.state, State::Booting), "finish_boot")?;
        self.set_state(if has_session {
            State::SignedIn
        } else {
            State::SignedOut
        });
        Ok(())
    }

    /// The host drew the first RN screen: the moment the D-42 policy may start the engine early.
    pub fn first_screen_drawn(&mut self) {
        if self.policy.starts_in_advance(&self.state) {
            self.request_engine();
        }
    }

    pub fn begin_sign_in(&mut self, method: SignInMethod) -> Result<(), AppError> {
        self.expect(
            matches!(self.state, State::SignedOut | State::SigningIn { .. }),
            "begin_sign_in",
        )?;
        let step = SignInStep::first_for(method);
        self.set_state(State::SigningIn { method, step });
        Ok(())
    }

    pub fn sign_in_step(&mut self, step: SignInStep) -> Result<(), AppError> {
        let State::SigningIn { method, .. } = self.state else {
            return Err(AppError::invalid("sign_in_step", &self.state));
        };
        self.set_state(State::SigningIn { method, step });
        Ok(())
    }

    pub fn sign_in_succeeded(&mut self) -> Result<(), AppError> {
        self.expect(
            matches!(self.state, State::SigningIn { .. }),
            "sign_in_succeeded",
        )?;
        self.set_state(State::SignedIn);
        Ok(())
    }

    /// A failed or cancelled attempt goes back to `SignedOut`; the cause travels as an event.
    pub fn sign_in_failed(&mut self) -> Result<(), AppError> {
        self.expect(
            matches!(self.state, State::SigningIn { .. }),
            "sign_in_failed",
        )?;
        self.set_state(State::SignedOut);
        Ok(())
    }

    /// Valid from any signed-in state; leaves the world and the preview first.
    pub fn sign_out(&mut self) -> Result<(), AppError> {
        self.expect(self.state.is_signed_in(), "sign_out")?;
        if self.state.in_world_flow() {
            self.set_overlay(false);
            self.send(EngineCommand::ExitWorld);
        }
        if self.state.is_preview() {
            self.send(EngineCommand::HideAvatarPreview);
        }
        self.avatar = None;
        self.worn_tokens.clear();
        self.catalog.set_owned(Vec::new(), TokenUrns::new());
        self.set_blocked(Vec::new());
        self.chat_mutes.clear();
        self.clear_nearby();
        self.set_state(State::SignedOut);
        Ok(())
    }

    /// Also valid while loading or in a world: it replaces the current destination.
    pub fn enter_world(&mut self, destination: Destination) -> Result<(), AppError> {
        self.expect(self.state.is_signed_in(), "enter_world")?;
        self.set_overlay(false);
        if self.state.is_preview() {
            self.send(EngineCommand::HideAvatarPreview);
        }
        self.send(EngineCommand::EnterWorld(destination.clone()));
        self.last_hud = None;
        self.clear_nearby();
        self.set_state(State::Loading {
            destination,
            progress: 0.0,
            unreachable: false,
        });
        Ok(())
    }

    /// Keeps the session: back to the menus.
    pub fn exit_world(&mut self) -> Result<(), AppError> {
        self.expect(self.state.in_world_flow(), "exit_world")?;
        if self.overlay {
            self.send(EngineCommand::HideAvatarPreview);
        }
        self.set_overlay(false);
        self.send(EngineCommand::ExitWorld);
        self.clear_nearby();
        self.set_state(State::SignedIn);
        Ok(())
    }

    /// In a world the preview is an overlay and the state stays `InWorld`.
    /// `still`: the shell shows images of the avatar (`avatar_still`), so the surface stays behind.
    pub fn show_avatar_preview(&mut self, rect: Rect, still: bool) -> Result<(), AppError> {
        // A scene teleport can start loading while the same overlay is still measuring.
        if matches!(self.state, State::InWorld { .. })
            || (self.overlay && matches!(self.state, State::Loading { .. }))
        {
            self.send(EngineCommand::ShowAvatarPreview { rect, still });
            self.preview_still = still;
            self.overlay = true;
            self.sync_surface();
            return Ok(());
        }
        self.expect(
            matches!(self.state, State::SignedIn | State::AvatarPreview { .. }),
            "show_avatar_preview",
        )?;
        self.send(EngineCommand::ShowAvatarPreview { rect, still });
        self.preview_still = still;
        self.set_state(State::AvatarPreview { rect });
        self.sync_surface();
        Ok(())
    }

    pub fn hide_avatar_preview(&mut self) -> Result<(), AppError> {
        if self.overlay {
            self.send(EngineCommand::HideAvatarPreview);
            self.set_overlay(false);
            return Ok(());
        }
        self.expect(self.state.is_preview(), "hide_avatar_preview")?;
        self.send(EngineCommand::HideAvatarPreview);
        self.set_state(State::SignedIn);
        Ok(())
    }

    fn set_overlay(&mut self, on: bool) {
        self.overlay = on;
        self.sync_surface();
    }

    /// The host raises the engine surface over the shell while a live preview shows.
    fn sync_surface(&mut self) {
        let on = (self.overlay || self.state.is_preview()) && !self.preview_still;
        if self.surface_on_top != on {
            self.surface_on_top = on;
            self.events.avatar_preview_mode(on);
        }
    }

    /// Hands a routed deep link to the engine, now or when it attaches.
    pub fn engine_link(&mut self, url: &str, cold: bool) {
        let command = EngineCommand::ApplyLink {
            url: url.to_string(),
            cold,
        };
        match &self.engine {
            Some(engine) => engine.send(command),
            None => self.pending_links.push(command),
        }
    }

    /// The engine started and registered itself: send what waited for it.
    pub fn engine_attach(&mut self, engine: Arc<dyn EngineSink>) {
        self.engine = Some(engine.clone());
        self.engine_requested = false;
        let links = std::mem::take(&mut self.pending_links);
        for command in links.into_iter().chain(std::mem::take(&mut self.queued)) {
            engine.send(command);
        }
        if !self.blocked.is_empty() {
            engine.send(EngineCommand::SetBlocked(self.blocked.clone()));
        }
        self.rendering_sent = None;
        self.sync_rendering();
    }

    pub fn engine_detach(&mut self) {
        self.engine = None;
        self.engine_requested = false;
        self.rendering_sent = None;
    }

    /// Engine events drive `Loading` → `InWorld`; ones that do not fit the state are ignored,
    /// since the engine and the shell are not in lockstep.
    pub fn engine_event(&mut self, event: EngineEvent) {
        match (event, &self.state) {
            (EngineEvent::LoadingStarted { .. }, State::Loading { destination, .. }) => {
                let next = State::Loading {
                    destination: destination.clone(),
                    progress: 0.0,
                    unreachable: false,
                };
                self.set_state(next);
            }
            // A load the engine starts on its own (a teleport, a portal, a scene reload) is
            // covered like an entry, until `LoadingFinished` reports the player placed.
            (EngineEvent::LoadingStarted { realm, parcel }, State::InWorld { .. }) => {
                let next = State::Loading {
                    destination: Destination {
                        realm: Some(realm),
                        parcel,
                    },
                    progress: 0.0,
                    unreachable: false,
                };
                self.set_state(next);
            }
            (EngineEvent::LoadingProgress(progress), State::Loading { destination, .. }) => {
                let next = State::Loading {
                    destination: destination.clone(),
                    progress: progress.clamp(0.0, 1.0),
                    unreachable: false,
                };
                self.set_state(next);
            }
            (EngineEvent::LoadingFinished { realm, parcel }, State::Loading { .. }) => {
                self.set_state(State::InWorld { realm, parcel });
            }
            (EngineEvent::SceneCrashed, state) if state.in_world_flow() => {
                self.events.scene_crashed()
            }
            (EngineEvent::Hud(snapshot), State::InWorld { .. }) => {
                self.events.hud(&snapshot);
                self.last_hud = Some(snapshot);
            }
            (EngineEvent::Chat(line), _) => self.events.chat(&line),
            (EngineEvent::UnreadChat(count), _) => self.events.unread_chat(count),
            (EngineEvent::OpenProfile(address), _) => self.events.open_profile(&address),
            (EngineEvent::FaceSnapshot(uri), state) if state.is_signed_in() => {
                self.events.face_snapshot(&uri)
            }
            (EngineEvent::UiState(ui), _) => self.events.ui_state(&ui),
            (EngineEvent::OpenBackpack { emotes }, _) => self.events.open_backpack(emotes),
            (EngineEvent::LoadingDetail(detail), State::Loading { .. }) => {
                self.events.loading_detail(&detail)
            }
            (EngineEvent::Avatar(avatar), state) if state.is_signed_in() => {
                let avatar = self.with_item_urns(avatar);
                self.events.avatar_changed(&avatar);
                self.avatar = Some(avatar);
            }
            (EngineEvent::AvatarStill(still), _) if self.preview_still => {
                self.events.avatar_still(&still)
            }
            (EngineEvent::Nearby(players), state) if state.in_world_flow() => {
                self.events.nearby(&players);
                self.nearby = players;
            }
            (EngineEvent::Notice(notice), state) => {
                tracing::debug!("engine notice: {notice:?} in {state:?}");
                // A refused entry leaves the player where they were: the menus. An unreachable one
                // stays pending, for the player to retry or leave.
                if let (
                    EngineNotice::EntryRefused { reason, .. },
                    State::Loading {
                        destination,
                        progress,
                        ..
                    },
                ) = (&notice, state)
                {
                    let next = if *reason == EntryRefusal::Unreachable {
                        State::Loading {
                            destination: destination.clone(),
                            progress: *progress,
                            unreachable: true,
                        }
                    } else {
                        State::SignedIn
                    };
                    self.set_state(next);
                }
                self.events.engine_notice(&notice);
            }
            (EngineEvent::SceneRequest { id, request }, _) => {
                self.events.scene_request(id, &request)
            }
            (EngineEvent::FocusMode(Some(video)), State::InWorld { .. }) => {
                self.focus = Some(video);
                self.events.focus_mode(Some(video));
            }
            // Only a world shows a video: the engine drops the screen it held for the tap.
            (EngineEvent::FocusMode(Some(_)), _) => {
                self.send(EngineCommand::Control(Control::FocusMode { rect: None }))
            }
            (EngineEvent::FocusMode(None), _) => self.end_focus(),
            _ => {}
        }
    }

    fn expect(&self, ok: bool, call: &'static str) -> Result<(), AppError> {
        if ok {
            Ok(())
        } else {
            Err(AppError::invalid(call, &self.state))
        }
    }

    fn set_state(&mut self, next: State) {
        if next == self.state {
            return;
        }
        self.state = next;
        if !matches!(self.state, State::InWorld { .. }) && self.focus.is_some() {
            self.send(EngineCommand::Control(Control::FocusMode { rect: None }));
            self.end_focus();
        }
        self.sync_surface();
        if !self.state.in_world_flow() && self.world_covered {
            self.world_covered = false;
            self.send(EngineCommand::Control(Control::WorldCovered {
                covered: false,
            }));
        }
        self.events.state_changed(&self.state);
        self.sync_rendering();
    }

    fn end_focus(&mut self) {
        if self.focus.take().is_some() {
            self.events.focus_mode(None);
        }
    }

    /// Rendering is on only while a state shows the engine and no shell page covers it (D-42).
    fn sync_rendering(&mut self) {
        let wanted = self.state.shows_engine() && !self.world_covered;
        if self.engine.is_some() && self.rendering_sent != Some(wanted) {
            self.rendering_sent = Some(wanted);
            self.send(EngineCommand::SetRendering(wanted));
        }
    }

    fn send(&mut self, command: EngineCommand) {
        match &self.engine {
            Some(engine) => engine.send(command),
            None => {
                self.queued.push(command);
                self.request_engine();
            }
        }
    }

    fn request_engine(&mut self) {
        if self.engine.is_none() && !self.engine_requested {
            self.engine_requested = true;
            self.events.engine_required();
        }
    }
}
