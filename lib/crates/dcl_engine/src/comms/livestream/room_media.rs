use std::collections::HashMap;

use futures_util::{FutureExt, StreamExt};
use livekit::{
    participant::RemoteParticipant,
    publication::RemoteTrackPublication,
    track::{RemoteAudioTrack, RemoteTrack, RemoteVideoTrack, TrackKind, TrackSource},
    webrtc::{
        audio_stream::native::NativeAudioStream, native::yuv_helper, video_frame::BoxVideoFrame,
        video_stream::native::NativeVideoStream,
    },
};
use tokio::{
    runtime::Runtime,
    sync::mpsc::{unbounded_channel, UnboundedReceiver},
    task::JoinHandle,
};

use super::{
    audio_ring::{AudioRing, STREAM_CHANNELS, STREAM_SAMPLE_RATE},
    frame_slot::{FrameSlot, RgbaFrame},
    is_streamer_identity, MediaControl, MediaKind, MediaSink, StreamEvent, StreamPublication,
    TrackControl, VideoTrackSourceKind,
};

/// The stream tracks of one LiveKit room, on the room's thread: announces them, subscribes only
/// the ones the registry asks for and decodes those into their sinks.
pub struct RoomMedia {
    control: TrackControl,
    commands: UnboundedReceiver<MediaControl>,
    publications: HashMap<String, RemoteTrackPublication>,
    sinks: HashMap<String, MediaSink>,
    tasks: HashMap<String, JoinHandle<()>>,
}

impl Default for RoomMedia {
    fn default() -> Self {
        let (sender, commands) = unbounded_channel();
        Self {
            control: TrackControl::new(sender),
            commands,
            publications: HashMap::new(),
            sinks: HashMap::new(),
            tasks: HashMap::new(),
        }
    }
}

impl RoomMedia {
    /// Any video track (player tokens are mic-only, so every video is an authorized stream) and
    /// the audio of streamer identities. A player's audio is voice chat.
    pub fn is_stream(identity: &str, kind: TrackKind) -> bool {
        kind == TrackKind::Video || is_streamer_identity(identity)
    }

    pub async fn next_command(&mut self) -> Option<MediaControl> {
        self.commands.recv().await
    }

    /// Registers a stream publication; the event announces it to the registry.
    pub fn published(
        &mut self,
        participant: &RemoteParticipant,
        publication: RemoteTrackPublication,
    ) -> Option<StreamEvent> {
        let identity = participant.identity().0;
        if !Self::is_stream(&identity, publication.kind()) {
            return None;
        }
        let sid = publication.sid().to_string();
        let event = StreamEvent::Published(StreamPublication {
            sid: sid.clone(),
            identity,
            kind: match publication.kind() {
                TrackKind::Video => MediaKind::Video,
                TrackKind::Audio => MediaKind::Audio,
            },
            source: match publication.source() {
                TrackSource::Screenshare => VideoTrackSourceKind::Screenshare,
                TrackSource::Camera => VideoTrackSourceKind::Camera,
                _ => VideoTrackSourceKind::Unknown,
            },
            muted: publication.is_muted(),
            control: self.control.clone(),
        });
        self.publications.insert(sid, publication);
        Some(event)
    }

    pub fn unpublished(&mut self, sid: &str) -> Option<StreamEvent> {
        self.publications.remove(sid)?;
        self.stop(sid);
        self.sinks.remove(sid);
        Some(StreamEvent::Unpublished {
            sid: sid.to_string(),
        })
    }

    pub fn muted(&self, sid: &str, muted: bool) -> Option<StreamEvent> {
        self.publications
            .contains_key(sid)
            .then(|| StreamEvent::Muted {
                sid: sid.to_string(),
                muted,
            })
    }

    pub fn command(&mut self, runtime: &Runtime, command: MediaControl) {
        match command {
            MediaControl::Subscribe { sid, sink } => {
                let Some(publication) = self.publications.get(&sid).cloned() else {
                    return;
                };
                self.sinks.insert(sid.clone(), sink);
                match publication.track() {
                    // An auto-subscribing room may have it already.
                    Some(track) => self.start(runtime, &sid, track),
                    None => publication.set_subscribed(true),
                }
            }
            MediaControl::Unsubscribe { sid } => {
                self.stop(&sid);
                self.sinks.remove(&sid);
                if let Some(publication) = self.publications.get(&sid) {
                    publication.set_subscribed(false);
                }
            }
        }
    }

    /// Returns false for a track that is not a stream (voice chat handles it).
    pub fn subscribed(
        &mut self,
        runtime: &Runtime,
        track: RemoteTrack,
        publication: &RemoteTrackPublication,
    ) -> bool {
        let sid = publication.sid().to_string();
        if !self.publications.contains_key(&sid) {
            return false;
        }
        if self.sinks.contains_key(&sid) {
            self.start(runtime, &sid, track);
        } else {
            // Auto-subscribed while no screen shows it.
            publication.set_subscribed(false);
        }
        true
    }

    /// A track the registry still wants is asked for again when the server dropped it. An
    /// unpublish also unsubscribes first, but the participant no longer lists the track then.
    pub fn unsubscribed(&mut self, participant: &RemoteParticipant, sid: &str) {
        if !self.tasks.contains_key(sid) {
            return;
        }
        self.stop(sid);
        let still_published = participant
            .track_publications()
            .keys()
            .any(|published| published.as_str() == sid);
        if let (true, Some(publication)) = (still_published, self.publications.get(sid)) {
            tracing::debug!("livekit stream: {sid} dropped by the server, subscribing again");
            publication.set_subscribed(true);
        }
    }

    fn start(&mut self, runtime: &Runtime, sid: &str, track: RemoteTrack) {
        self.stop(sid);
        let task = match (self.sinks.get(sid), track) {
            (Some(MediaSink::Video(slot)), RemoteTrack::Video(video)) => {
                runtime.spawn(decode_video(video, slot.clone()))
            }
            (Some(MediaSink::Audio(ring)), RemoteTrack::Audio(audio)) => {
                runtime.spawn(decode_audio(audio, ring.clone()))
            }
            _ => return,
        };
        self.tasks.insert(sid.to_string(), task);
    }

    fn stop(&mut self, sid: &str) {
        if let Some(task) = self.tasks.remove(sid) {
            task.abort();
        }
    }
}

/// Converts the newest frame only: frames that arrived while the previous one was converted are
/// already stale. The conversion runs off the room's thread, which also carries voice and data.
async fn decode_video(video: RemoteVideoTrack, slot: FrameSlot) {
    let mut stream = NativeVideoStream::new(video.rtc_track());
    while let Some(mut frame) = stream.next().await {
        while let Some(Some(newer)) = stream.next().now_or_never() {
            frame = newer;
        }
        let slot = slot.clone();
        if tokio::task::spawn_blocking(move || convert(&slot, frame))
            .await
            .is_err()
        {
            return;
        }
    }
}

fn convert(slot: &FrameSlot, frame: BoxVideoFrame) {
    let buffer = frame.buffer;
    let (width, height) = (buffer.width(), buffer.height());
    if width == 0 || height == 0 {
        return;
    }
    let i420 = buffer.to_i420();
    let (stride_y, stride_u, stride_v) = i420.strides();
    let (data_y, data_u, data_v) = i420.data();
    let mut data = slot.buffer((width * height * 4) as usize);
    // libyuv's ABGR is R, G, B, A in memory: Godot's RGBA8.
    yuv_helper::i420_to_abgr(
        data_y,
        stride_y,
        data_u,
        stride_u,
        data_v,
        stride_v,
        &mut data,
        width * 4,
        width as i32,
        height as i32,
    );
    slot.publish(RgbaFrame {
        width,
        height,
        data,
    });
}

async fn decode_audio(audio: RemoteAudioTrack, ring: AudioRing) {
    let mut stream = NativeAudioStream::new(
        audio.rtc_track(),
        STREAM_SAMPLE_RATE as i32,
        STREAM_CHANNELS as i32,
    );
    while let Some(frame) = stream.next().await {
        ring.push(&frame.data, frame.num_channels as usize);
    }
}
