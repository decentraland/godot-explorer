//! LiveKit streams on `livekit-video://` screens: the tracks the rooms announce, the one each
//! screen shows, and the subscriptions, which only exist while a screen in the player's scene
//! shows the stream.
//!
//! Rooms announce publications (`StreamEvent`) without subscribing. The `StreamRegistry` picks
//! what the screens show and asks the room for exactly those tracks (`TrackControl`). A subscribed
//! track writes into a `FrameSlot` (video) or an `AudioRing` (audio) that the main thread reads
//! once per frame.

pub mod audio_ring;
pub mod frame_slot;
pub mod registry;
#[cfg(feature = "use_livekit")]
pub mod room_media;

use tokio::sync::mpsc::UnboundedSender;

use self::{audio_ring::AudioRing, frame_slot::FrameSlot};

pub const LIVEKIT_VIDEO_SCHEME: &str = "livekit-video://";
pub const CURRENT_STREAM: &str = "current-stream";

/// What a `livekit-video://` screen shows.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum StreamSource {
    /// `livekit-video://current-stream`: the stream the explorer picks.
    Current,
    /// `livekit-video://<identity>/<sid>`: one track, as `getActiveVideoStreams` lists it.
    Track { identity: String, sid: String },
}

impl StreamSource {
    /// `None` when `url` is not a `livekit-video://` url. Any form other than
    /// `<identity>/<sid>` shows the picked stream, as every form did before tracks could be named.
    pub fn from_url(url: &str) -> Option<Self> {
        let rest = url.strip_prefix(LIVEKIT_VIDEO_SCHEME)?;
        if rest == CURRENT_STREAM {
            return Some(Self::Current);
        }
        match rest.rsplit_once('/') {
            Some((identity, sid)) if !identity.is_empty() && !sid.is_empty() => Some(Self::Track {
                identity: identity.to_string(),
                sid: sid.to_string(),
            }),
            _ => Some(Self::Current),
        }
    }

    pub fn track_url(identity: &str, sid: &str) -> String {
        format!("{LIVEKIT_VIDEO_SCHEME}{identity}/{sid}")
    }
}

/// True when a LiveKit participant identity belongs to a media streamer rather than a player.
/// Streamer identities come in three shapes (decentraland/comms-gatekeeper
/// `src/logic/cast/cast.ts`):
/// - `{identity}-streamer` — legacy RTMP ingress participants
/// - `stream:{placeId}:{uuid}` — DCL Cast v2 browser streamers
/// - `presentation-bot:{...}` — presentation bots (slides / video playback)
pub fn is_streamer_identity(identity: &str) -> bool {
    identity.ends_with("-streamer")
        || identity.starts_with("stream:")
        || identity.starts_with("presentation-bot:")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaKind {
    Video,
    Audio,
}

/// LiveKit video track source, mapped from `livekit::track::TrackSource`. Screenshare ranks above
/// cameras in stream selection.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VideoTrackSourceKind {
    Screenshare,
    Camera,
    Unknown,
}

/// A stream track a room announced: any video track (player tokens are mic-only, so every video
/// is an authorized stream) and the audio of streamer identities.
#[derive(Debug, Clone)]
pub struct StreamPublication {
    pub sid: String,
    pub identity: String,
    pub kind: MediaKind,
    pub source: VideoTrackSourceKind,
    pub muted: bool,
    pub control: TrackControl,
}

#[derive(Debug, Clone)]
pub enum StreamEvent {
    Published(StreamPublication),
    Unpublished {
        sid: String,
    },
    Muted {
        sid: String,
        muted: bool,
    },
    /// Ordered speaker identities, loudest first.
    ActiveSpeakers(Vec<String>),
}

/// Where a subscribed track delivers its media.
#[derive(Clone)]
pub enum MediaSink {
    Video(FrameSlot),
    Audio(AudioRing),
}

pub enum MediaControl {
    Subscribe { sid: String, sink: MediaSink },
    Unsubscribe { sid: String },
}

/// Subscribes and unsubscribes the tracks of one room. The room's own thread runs the commands:
/// LiveKit's publication calls need its runtime.
#[derive(Clone)]
pub struct TrackControl {
    sender: UnboundedSender<MediaControl>,
}

impl std::fmt::Debug for TrackControl {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TrackControl")
            .field("closed", &self.sender.is_closed())
            .finish()
    }
}

impl TrackControl {
    pub fn new(sender: UnboundedSender<MediaControl>) -> Self {
        Self { sender }
    }

    pub fn subscribe(&self, sid: &str, sink: MediaSink) {
        let _ = self.sender.send(MediaControl::Subscribe {
            sid: sid.to_string(),
            sink,
        });
    }

    pub fn unsubscribe(&self, sid: &str) {
        let _ = self.sender.send(MediaControl::Unsubscribe {
            sid: sid.to_string(),
        });
    }

    /// The room is gone: its tracks with it.
    pub fn is_closed(&self) -> bool {
        self.sender.is_closed()
    }

    pub fn same_room(&self, other: &TrackControl) -> bool {
        self.sender.same_channel(&other.sender)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_stream_url() {
        assert_eq!(
            StreamSource::from_url("livekit-video://current-stream"),
            Some(StreamSource::Current)
        );
    }

    #[test]
    fn track_url_keeps_colons_in_the_identity() {
        assert_eq!(
            StreamSource::from_url("livekit-video://stream:place-1:abc/TR_123"),
            Some(StreamSource::Track {
                identity: "stream:place-1:abc".into(),
                sid: "TR_123".into()
            })
        );
        assert_eq!(
            StreamSource::from_url(&StreamSource::track_url("presentation-bot:x", "TR_9")),
            Some(StreamSource::Track {
                identity: "presentation-bot:x".into(),
                sid: "TR_9".into()
            })
        );
    }

    #[test]
    fn other_livekit_forms_show_the_current_stream() {
        assert_eq!(
            StreamSource::from_url("livekit-video://"),
            Some(StreamSource::Current)
        );
        assert_eq!(
            StreamSource::from_url("livekit-video://something"),
            Some(StreamSource::Current)
        );
        assert_eq!(
            StreamSource::from_url("livekit-video://id/"),
            Some(StreamSource::Current)
        );
    }

    #[test]
    fn other_schemes_are_not_streams() {
        assert_eq!(StreamSource::from_url("https://x/video.mp4"), None);
    }

    #[test]
    fn detects_legacy_rtmp_ingress_streamer_suffix() {
        assert!(is_streamer_identity(
            "0x95e9a6bf9f8130bbfdb7b09ac1caefc8fda806f5-streamer"
        ));
    }

    #[test]
    fn detects_cast_v2_browser_streamer_prefix() {
        assert!(is_streamer_identity(
            "stream:6da24e2c-8557-4a67-96b0-1e6a56f1e546:9f0c4f9b-2f6a-4a6e-8f0e-2b8b8c0d1e2f"
        ));
    }

    #[test]
    fn detects_presentation_bot_prefix() {
        assert!(is_streamer_identity("presentation-bot:room-42"));
    }

    #[test]
    fn rejects_regular_wallet_identities() {
        assert!(!is_streamer_identity(
            "0x7d272f93f85d4094c889d386690a1ce925deaee7"
        ));
        assert!(!is_streamer_identity("authoritative-server"));
        assert!(!is_streamer_identity(
            "watch:world-prd-scene-room-gather.dcl.eth-bafkreid:uuid"
        ));
    }
}
