use std::sync::{Arc, RwLock};

use ethers_core::types::H160;
use godot::builtin::Vector2;
use http::Uri;
use serde::Serialize;

use crate::auth::decentraland_auth_server::CreateRequest;

use super::common::{SceneTestPlan, SceneTestResult};

#[derive(Debug, Clone, PartialEq)]
pub enum PortableLocation {
    Urn(String),
    Ens(String),
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SpawnResponse {
    pub pid: String,
    pub parent_cid: String,
    pub name: String,
    pub ens: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AvatarForUserData {
    pub body_shape: String,
    pub skin_color: String,
    pub hair_color: String,
    pub eye_color: String,
    pub wearables: Vec<String>,
    pub snapshots: Option<Snapshots>,
}

#[derive(Serialize, Debug)]
pub struct Snapshots {
    pub face256: String,
    pub body: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UserData {
    pub display_name: String,
    pub public_key: Option<String>,
    pub has_connected_web3: bool,
    pub user_id: String,
    pub version: u32,
    pub avatar: Option<AvatarForUserData>,
}

/// One row of `getActiveVideoStreams`: `track_sid` is the `livekit-video://` url a VideoPlayer
/// shows it with; `source_type` is the protocol's `VideoTrackSourceType`.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ActiveVideoStream {
    pub identity: String,
    pub track_sid: String,
    pub source_type: i32,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ContentMapping {
    pub file: String,
    pub hash: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GetSceneInformationResponse {
    pub urn: String,
    pub content: Vec<ContentMapping>,
    pub metadata_json: String,
    pub base_url: String,
}

#[derive(Debug, Clone)]
pub struct RpcResultSender<T>(Arc<RwLock<Option<tokio::sync::oneshot::Sender<T>>>>);

impl<T: 'static> RpcResultSender<T> {
    pub fn new(sender: tokio::sync::oneshot::Sender<T>) -> Self {
        Self(Arc::new(RwLock::new(Some(sender))))
    }

    pub fn send(&self, result: T) {
        if let Ok(mut guard) = self.0.write() {
            if let Some(response) = guard.take() {
                if response.send(result).is_err() {
                    tracing::error!("Failed to send rpc response");
                }
            }
        }
    }

    pub fn take(&self) -> tokio::sync::oneshot::Sender<T> {
        self.0
            .write()
            .ok()
            .and_then(|mut guard| guard.take())
            .unwrap()
    }
}

impl<T: 'static> From<tokio::sync::oneshot::Sender<T>> for RpcResultSender<T> {
    fn from(value: tokio::sync::oneshot::Sender<T>) -> Self {
        RpcResultSender::new(value)
    }
}

/// Specifies the recipient of a network message
#[derive(Debug, Clone, Copy)]
pub enum NetworkMessageRecipient {
    /// Broadcast to all peers
    All,
    /// Send to a specific peer by their Ethereum address
    Peer(H160),
    /// Send to the authoritative multiplayer server
    AuthServer,
}

#[derive(Debug)]
pub enum RpcCall {
    // Restricted Actions
    ChangeRealm {
        to: String,
        message: Option<String>,
        response: RpcResultSender<Result<(), String>>,
    },
    MovePlayerTo {
        position_target: [f32; 3],
        camera_target: Option<[f32; 3]>,
        avatar_target: Option<[f32; 3]>,
    },
    TeleportTo {
        /// Absent = the realm's default spawn (only meaningful together with `realm`).
        world_coordinates: Option<[i32; 2]>,
        /// Absent = the parcel is in the player's current realm.
        realm: Option<String>,
        response: RpcResultSender<Result<(), String>>,
    },
    OpenNftDialog {
        urn: String,
        response: RpcResultSender<Result<(), String>>,
    },
    OpenExternalUrl {
        url: Uri,
        response: RpcResultSender<Result<(), String>>,
    },
    TriggerEmote {
        emote_id: String,
        // -1 = full body (absent), 0 = AvatarMask::AM_UPPER_BODY
        mask: i64,
    },
    TriggerSceneEmote {
        emote_src: String,
        looping: bool,
        mask: i64,
    },
    /// `stopEmote` — ends whatever the local player is playing right now. Carries no
    /// payload (`StopEmoteRequest` is empty upstream) and is *permanent*: it also drops
    /// a masked emote suspended at a scene boundary, so re-entering can't resurrect it.
    StopEmote,
    // Portable Experiences
    SpawnPortable {
        location: PortableLocation,
        response: RpcResultSender<Result<SpawnResponse, String>>,
    },
    KillPortable {
        location: PortableLocation,
        response: RpcResultSender<bool>,
    },
    ListPortables {
        response: RpcResultSender<Vec<SpawnResponse>>,
    },
    SceneTestPlan {
        body: SceneTestPlan,
    },
    SceneTestResult {
        body: SceneTestResult,
    },
    /// Scene-test mode only: press or release one of the player's input actions; a press with
    /// `frames` > 0 is released by the engine after exactly that many frames.
    SimulateInput {
        action: String,
        pressed: bool,
        strength: f32,
        frames: u32,
    },
    /// Scene-test mode only: a shell command, a setting change or a debug-hub query (`kind`), with
    /// its JSON `payload`; the reply is JSON.
    TestCommand {
        kind: String,
        payload: String,
        response: RpcResultSender<Result<String, String>>,
    },
    /// Scene-test mode only: play a named touch gesture (`joystick`, `look`, `pinch`), one event of
    /// one `finger` (`press`, `drag`, `lift`) or a `focus_out` through the mobile controls.
    SimulateGesture {
        kind: String,
        x: f32,
        y: f32,
        strength: f32,
        frames: u32,
        finger: i32,
    },
    SendAsync {
        body: CreateRequest,
        response: RpcResultSender<Result<serde_json::Value, String>>,
    },
    SendCommsMessage {
        body: Vec<u8>,
        recipient: NetworkMessageRecipient,
    },
    GetTextureSize {
        src: String,
        response: RpcResultSender<Result<Vector2, String>>,
    },
    GetActiveVideoStreams {
        response: RpcResultSender<Vec<ActiveVideoStream>>,
    },
    // Analytics: the scene subscribed to `localeChanged` (once per scene)
    SceneLocaleRequested {
        locale: String,
    },
}

#[derive(Debug)]
pub enum LocalCall {
    PlayersGetPlayerData {
        user_id: String,
        response: RpcResultSender<Option<UserData>>,
    },
    PlayersGetPlayersInScene {
        response: RpcResultSender<Vec<String>>,
    },
    PlayersGetConnectedPlayers {
        response: RpcResultSender<Vec<String>>,
    },
}
