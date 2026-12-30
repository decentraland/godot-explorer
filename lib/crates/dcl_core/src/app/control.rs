//! Typed commands from the shell to the running engine and the facts the engine reports back.
//! The core forwards them; the engine-side code executes and observes (D-3).

/// The physical pixels the HUD keeps clear on each side (notch, gesture bar, joypad).
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct HudInsets {
    pub top: f32,
    pub right: f32,
    pub bottom: f32,
    pub left: f32,
}

/// What the avatar preview camera frames: the whole body or one wearable category.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum CameraFocus {
    Overall,
    Head,
    Torso,
    Legs,
    Feet,
    Hands,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum ColorTarget {
    Skin,
    Hair,
    Eyes,
}

/// What the shell asks of the engine once a world or the avatar preview is up. All of them are
/// ignored by an engine that has nothing to apply them to (no world, no preview). Deserializable as
/// `{"type": "set_color", ...}` so scene tests can send the same commands.
#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum Control {
    /// Move the player inside the current world.
    Teleport {
        parcel: super::Parcel,
    },
    SendChat {
        text: String,
    },
    /// An emote the player does in the world.
    Emote {
        urn: String,
    },
    SetHudInsets {
        insets: HudInsets,
    },
    SetChatWidth {
        width: f32,
    },
    ChatOpen {
        open: bool,
    },
    HideUi {
        hidden: bool,
    },
    FocusCamera {
        focus: CameraFocus,
    },
    /// How much of the avatar window is visible, in device pixels from its top edge: a category is
    /// framed inside that strip, so the camera follows the drawer. Negative: the whole window.
    PreviewClip {
        bottom: i32,
    },
    Equip {
        urn: String,
    },
    Unequip {
        urn: String,
    },
    SetBodyShape {
        urn: String,
    },
    /// The whole look in one edit, so a preset lands without the avatars in between.
    SetLook {
        body_shape: String,
        wearables: Vec<String>,
        skin: String,
        hair: String,
        eyes: String,
    },
    /// `color` is `#rrggbb`.
    SetColor {
        target: ColorTarget,
        color: String,
    },
    /// Whose avatar the preview shows; `address` empty goes back to the player's own.
    PreviewProfile {
        address: String,
    },
    /// An emote played on the preview avatar.
    PlayPreviewEmote {
        urn: String,
    },
    /// Stops the emote the preview avatar is playing.
    StopPreviewEmote,
    /// A wearable tried on the preview avatar only: never part of the avatar the core saves.
    /// Empty `urn` takes it off.
    PreviewWearable {
        urn: String,
    },
    SetEmoteSlot {
        slot: u32,
        urn: String,
    },
    RandomizeAvatar,
    /// Hot reload: the preview server the scenes of the world follow.
    SetPreviewUrl {
        url: String,
    },
    SetName {
        name: String,
    },
    /// Connects to the room again after a disconnect the player chose to retry.
    Reconnect,
    /// Reloads the current place behind the loading screen, like `/reload`: the player lands on
    /// the scene's spawn point.
    ReloadScene,
    /// The password the player gave for a protected world, checked by the shell; the engine
    /// presents it when it connects to `realm`.
    SetWorldSecret {
        realm: String,
        secret: String,
    },
    /// The user's answer to a `scene_request` event.
    AnswerSceneRequest {
        id: u32,
        accepted: bool,
    },
    /// A full-screen shell page hides the world (the in-world Discover): the engine stops drawing
    /// it and mutes its scenes until the page goes. Cleared when the player leaves the world.
    WorldCovered {
        covered: bool,
    },
    /// Focus Mode: where the shell leaves room for the video the player tapped, in physical
    /// pixels; the engine draws the video there over the world. `None` leaves Focus Mode.
    FocusMode {
        rect: Option<super::Rect>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Enum))]
pub enum CameraMode {
    FirstPerson,
    ThirdPerson,
    /// A scene's virtual camera holds the view.
    Cinematic,
}

/// The player's whereabouts, sent a few times a second while in a world.
#[derive(Clone, Debug, PartialEq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct HudSnapshot {
    pub parcel: super::Parcel,
    pub realm: String,
    pub fps: f32,
    pub position: Vec3,
    /// Base parcel of the scene the player is in; `None` while no scene is loaded there.
    pub scene_base: Option<super::Parcel>,
    /// Degrees; yaw around the up axis, pitch up and down.
    pub camera_yaw: f32,
    pub camera_pitch: f32,
    pub camera_mode: CameraMode,
    /// A scene fixed the camera mode, so pinching does not switch it.
    pub camera_mode_locked: bool,
    /// The movement joystick is on screen (a scene can hide it).
    pub joystick_visible: bool,
}

/// Who wrote a chat line, when the engine could resolve them.
#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct ChatProfile {
    pub name: String,
    pub has_claimed_name: bool,
    pub profile_picture_url: String,
}

#[derive(Clone, Debug, PartialEq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct ChatLine {
    pub address: String,
    pub message: String,
    pub timestamp: f64,
    pub profile: Option<ChatProfile>,
}

/// A remote player in the same world, as the engine knows them.
#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct NearbyPlayer {
    /// Lowercase hex with `0x`.
    pub address: String,
    pub name: String,
    pub has_claimed_name: bool,
    /// Empty when the profile carried no face snapshot.
    pub profile_picture_url: String,
}

/// The playing video screen the player tapped, which the shell shows in Focus Mode.
#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct FocusVideo {
    /// Width over height of the stream: 16:9 until its first frame, then the real one.
    pub aspect: f32,
}

/// Visibility of the engine's own UI, which the shell mirrors.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct UiState {
    pub hidden: bool,
    pub chat_open: bool,
}

/// The equipped avatar; colors are `#rrggbb`, an empty emote slot is `""`.
#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct AvatarState {
    pub body_shape: String,
    pub wearables: Vec<String>,
    pub emotes: Vec<String>,
    pub skin: String,
    pub hair: String,
    pub eyes: String,
}

/// How far the world's content has downloaded.
#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "ffi", derive(uniffi::Record))]
pub struct LoadingDetail {
    pub loaded: u64,
    pub total: u64,
    pub mbps: f32,
    /// 0..100
    pub percent: f32,
}
