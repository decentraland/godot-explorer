use std::fmt;

/// A scene parcel on the world grid.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct Parcel {
    pub x: i32,
    pub y: i32,
}

impl Parcel {
    pub fn new(x: i32, y: i32) -> Self {
        Self { x, y }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum SignInMethod {
    Guest,
    Email,
    Browser,
    Wallet,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum SignInStep {
    Starting,
    AwaitingCode,
    AwaitingBrowser,
    AwaitingWallet,
}

impl SignInStep {
    pub(super) fn first_for(method: SignInMethod) -> Self {
        match method {
            SignInMethod::Guest => Self::Starting,
            SignInMethod::Email => Self::Starting,
            SignInMethod::Browser => Self::AwaitingBrowser,
            SignInMethod::Wallet => Self::AwaitingWallet,
        }
    }
}

/// Pixels in the host's surface, where the avatar preview or the focused video should render.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// A full-body image of the avatar for the shell to frame, and where its head is in it.
#[derive(Clone, Debug, PartialEq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct AvatarStill {
    /// Absolute path of a PNG.
    pub path: String,
    /// The head (hair and hats included), as fractions of the image's width and height.
    pub head_x: f32,
    pub head_y: f32,
    pub head_width: f32,
    pub head_height: f32,
}

#[derive(Clone, Debug, PartialEq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct Destination {
    /// Realm URL; `None` is the default realm.
    pub realm: Option<String>,
    pub parcel: Option<Parcel>,
}

#[derive(Clone, Debug, PartialEq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum State {
    Booting,
    SignedOut,
    SigningIn {
        method: SignInMethod,
        step: SignInStep,
    },
    SignedIn,
    AvatarPreview {
        rect: Rect,
    },
    Loading {
        destination: Destination,
        progress: f32,
        /// The place could not be reached: the entry waits for the player to retry or leave.
        unreachable: bool,
    },
    InWorld {
        realm: String,
        parcel: Parcel,
    },
}

impl State {
    pub fn is_signed_in(&self) -> bool {
        matches!(
            self,
            Self::SignedIn
                | Self::AvatarPreview { .. }
                | Self::Loading { .. }
                | Self::InWorld { .. }
        )
    }

    pub fn is_preview(&self) -> bool {
        matches!(self, Self::AvatarPreview { .. })
    }

    pub fn in_world_flow(&self) -> bool {
        matches!(self, Self::Loading { .. } | Self::InWorld { .. })
    }

    /// The states in which the engine surface is visible and rendering.
    pub fn shows_engine(&self) -> bool {
        self.is_preview() || self.in_world_flow()
    }
}

/// Something the engine tells the shell the player has to hear about.
#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum EngineNotice {
    /// The destination was refused, so the player stays where they were.
    EntryRefused { reason: EntryRefusal, realm: String },
    /// The comms connection ended and reconnecting did not bring it back.
    Disconnected { reason: DisconnectReason },
    /// The connection came back while a `Disconnected` notice was up.
    DisconnectRecovered,
    /// The scene's own room banned the player.
    Banned,
    /// The device is running out of memory in this scene.
    LowMemory,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum EntryRefusal {
    PrivateWorld,
    NeedsPassword,
    NotFound,
    /// The place could not be asked about: the network failed or was too slow. Entering is still
    /// pending, so retrying it is entering the same destination again.
    Unreachable,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum DisconnectReason {
    /// The account logged in somewhere else.
    DuplicateSession,
    RoomClosed,
    /// The platform banned the account: signing in with another one is the way out.
    PlatformBan,
    Other,
}

/// Core → engine. The engine executes; it never decides.
#[derive(Clone, Debug, PartialEq)]
pub enum EngineCommand {
    EnterWorld(Destination),
    ExitWorld,
    /// `still`: the engine renders the avatar off-screen and reports images of it
    /// (`EngineEvent::AvatarStill`) instead of drawing over the shell.
    ShowAvatarPreview {
        rect: Rect,
        still: bool,
    },
    HideAvatarPreview,
    SetRendering(bool),
    /// The avatar the core computed from an edit; the engine renders it.
    ApplyAvatar(super::AvatarState),
    /// The profile the core saved, as JSON content: the engine makes it the player's own.
    CommitAvatar(String),
    /// A whole look from a preset: the engine shows the loading state, not the avatar it replaces.
    ApplyLook(super::AvatarState),
    Control(super::Control),
    /// A deep link the core routed: the engine applies the engine settings it carries
    /// (`skip-gltf`, `gp-benchmark`, comms and content overrides). `cold` when it launched the app.
    ApplyLink {
        url: String,
        cold: bool,
    },
    /// Everyone the user blocked or was blocked by: the engine hides their avatars and chat.
    SetBlocked(Vec<String>),
    /// The network came back after the connection monitor lost it: the engine loads again what
    /// failed to download meanwhile and reconnects comms without waiting out their backoff.
    RetryFailedDownloads,
}

/// Engine → core.
#[derive(Clone, Debug, PartialEq)]
pub enum EngineEvent {
    /// The engine started loading, entering or again inside the world, toward this place; no
    /// parcel when the realm's spawn point decides where the player lands.
    LoadingStarted {
        realm: String,
        parcel: Option<Parcel>,
    },
    LoadingProgress(f32),
    LoadingFinished {
        realm: String,
        parcel: Parcel,
    },
    SceneCrashed,
    Hud(super::HudSnapshot),
    Chat(super::ChatLine),
    UnreadChat(u32),
    /// The player clicked an avatar or its name: the shell opens that profile.
    OpenProfile(String),
    /// The owner's face was rendered locally: `uri` is a `data:` URI the shell shows (ADR-290).
    FaceSnapshot(String),
    UiState(super::UiState),
    OpenBackpack {
        emotes: bool,
    },
    LoadingDetail(super::LoadingDetail),
    Avatar(super::AvatarState),
    /// A new image of the still preview.
    AvatarStill(AvatarStill),
    /// The remote players in the world changed (someone came, left or their profile loaded).
    Nearby(Vec<super::NearbyPlayer>),
    /// The player has to hear about this; see `EngineNotice`.
    Notice(EngineNotice),
    /// A scene asked the user for something; answered with `Control::AnswerSceneRequest`.
    SceneRequest {
        id: crate::scene_requests::RequestId,
        request: crate::scene_requests::SceneRequest,
    },
    /// The player tapped a playing video screen, or its size became known (`Some`); the focused
    /// screen went away (`None`).
    FocusMode(Option<super::FocusVideo>),
}

/// What the attached engine implements.
pub trait EngineSink: Send + Sync {
    fn send(&self, command: EngineCommand);
}

/// What the host and the shell observe (the FFI callback interface forwards these).
pub trait AppEvents: Send + Sync {
    fn state_changed(&self, state: &State);
    /// The host creates the engine view; the engine then attaches itself (D-42).
    fn engine_required(&self);
    /// The host flips the surface order.
    fn avatar_preview_mode(&self, on: bool);
    fn scene_crashed(&self);
    /// A sign-in step failed; `code` is stable and the shell maps it to copy.
    fn auth_error(&self, _code: &str) {}
    /// The shell shows `request.url` in a browser or webview.
    fn open_url(&self, _request: &crate::OpenUrlRequest) {}
    fn settings_changed(&self, _entry: &crate::settings::SettingEntry) {}
    fn hud(&self, _snapshot: &super::HudSnapshot) {}
    fn chat(&self, _line: &super::ChatLine) {}
    fn unread_chat(&self, _count: u32) {}
    /// The player asked to see a profile: an avatar or a name was clicked.
    fn open_profile(&self, _address: &str) {}
    /// The owner's face picture was rendered; `uri` is a `data:` URI the shell shows.
    fn face_snapshot(&self, _uri: &str) {}
    fn ui_state(&self, _state: &super::UiState) {}
    fn open_backpack(&self, _emotes: bool) {}
    fn loading_detail(&self, _detail: &super::LoadingDetail) {}
    fn avatar_changed(&self, _avatar: &super::AvatarState) {}
    /// A new image of the still avatar preview.
    fn avatar_still(&self, _still: &AvatarStill) {}
    fn nearby(&self, _players: &[super::NearbyPlayer]) {}
    fn scene_request(
        &self,
        _id: crate::scene_requests::RequestId,
        _request: &crate::scene_requests::SceneRequest,
    ) {
    }
    fn engine_notice(&self, _notice: &EngineNotice) {}
    /// Focus Mode opens on a video (or its aspect changes) with `Some` and ends with `None`.
    fn focus_mode(&self, _video: Option<super::FocusVideo>) {}
    /// A panic or error the keep/drop policy let through, for the crash reporter.
    fn report(&self, _payload: &crate::hub::ReportPayload) {}
    /// A tag to add to (or, with `None`, remove from) every later crash report. Batched by the
    /// core: the latest value per key, at most a few times a second.
    fn report_tag(&self, _key: &str, _value: Option<&str>) {}
    /// The remote feature flags were fetched, or failed and keep their defaults.
    fn flags_loaded(&self) {}
}

#[derive(Debug, PartialEq)]
pub struct AppError {
    pub call: &'static str,
    pub state: String,
}

impl AppError {
    pub(super) fn invalid(call: &'static str, state: &State) -> Self {
        Self {
            call,
            state: format!("{state:?}"),
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} is not valid in state {}", self.call, self.state)
    }
}

impl std::error::Error for AppError {}
