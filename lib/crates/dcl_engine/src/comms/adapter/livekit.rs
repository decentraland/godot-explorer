use std::sync::{
    atomic::{AtomicU8, Ordering},
    Arc,
};

use ethers_core::types::H160;
use futures_util::StreamExt;
use http::Uri;
use livekit::{id::ParticipantIdentity, DataPacket, RoomOptions};

#[cfg(feature = "use_voice_chat")]
use livekit::{
    options::TrackPublishOptions,
    track::{LocalAudioTrack, LocalTrack, TrackSource},
    webrtc::{
        audio_source::native::NativeAudioSource,
        prelude::{AudioSourceOptions, RtcAudioSource},
    },
};
use prost::Message;
use tokio::sync::mpsc::error::TrySendError;

use crate::{
    auth::wallet::AsH160,
    comms::profile::UserProfile,
    dcl::{components::proto_components::kernel::comms::rfc4, scene_apis::NetworkMessageRecipient},
    godot_classes::dcl_global::DclGlobal,
};

use super::{
    adapter_trait::Adapter,
    message_processor::{IncomingMessage, MessageType, Rfc4Message, VoiceFrameData, VoiceInitData},
};
use crate::comms::livestream::{room_media::RoomMedia, StreamEvent};

// Constants
const CHANNEL_SIZE: usize = 1000;
/// How long a dropped room gets to leave the server politely before its runtime goes.
const CLOSE_GRACE: std::time::Duration = std::time::Duration::from_secs(2);

/// Split a `livekit:`-style connection string into the websocket address and the
/// access token. The authority (host AND port) is preserved — production URLs
/// carry no explicit port, but local/self-hosted servers do.
fn parse_conn_string(remote_address: &str) -> Option<(String, String)> {
    let url = Uri::try_from(remote_address).ok()?;
    let address = format!(
        "{}://{}{}",
        url.scheme_str().unwrap_or_default(),
        url.authority().map(|a| a.as_str()).unwrap_or_default(),
        url.path()
    );
    let token = url
        .query()
        .unwrap_or_default()
        .split('&')
        .filter_map(|par| par.split_once('='))
        .find(|(key, _)| *key == "access_token")
        .map(|(_, value)| value.to_owned())
        .unwrap_or_default();
    Some((address, token))
}

// Connection state values shared with the background livekit thread
const LK_STATE_CONNECTING: u8 = 0;
const LK_STATE_CONNECTED: u8 = 1;
const LK_STATE_RECONNECTING: u8 = 2;
const LK_STATE_DISCONNECTED: u8 = 3;
const LK_STATE_REMOVED: u8 = 4;

fn mark_disconnected(state: &AtomicU8) {
    let _ = state.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |value| {
        (value != LK_STATE_REMOVED).then_some(LK_STATE_DISCONNECTED)
    });
}

fn disconnect_reason(
    reason: livekit::DisconnectReason,
    room_id: &str,
) -> super::message_processor::DisconnectReason {
    use super::message_processor::DisconnectReason;
    match reason {
        livekit::DisconnectReason::DuplicateIdentity => DisconnectReason::DuplicateIdentity,
        livekit::DisconnectReason::RoomClosed | livekit::DisconnectReason::RoomDeleted => {
            DisconnectReason::RoomClosed
        }
        livekit::DisconnectReason::ParticipantRemoved
            if room_id.starts_with("archipelago-livekit-") =>
        {
            DisconnectReason::IslandRemoved
        }
        livekit::DisconnectReason::ParticipantRemoved => DisconnectReason::Kicked,
        _ => DisconnectReason::Other,
    }
}

pub struct NetworkMessage {
    pub data: Vec<u8>,
    pub unreliable: bool,
    pub recipient: NetworkMessageRecipient,
}

pub struct LivekitRoom {
    sender_to_thread: tokio::sync::mpsc::Sender<NetworkMessage>,
    #[cfg(feature = "use_voice_chat")]
    mic_sender_to_thread: tokio::sync::mpsc::Sender<Vec<i16>>,
    receiver_from_thread:
        tokio::sync::mpsc::Receiver<crate::comms::adapter::message_processor::IncomingMessage>,
    #[allow(dead_code)]
    room_id: String,
    message_processor_sender: Option<
        tokio::sync::mpsc::Sender<crate::comms::adapter::message_processor::IncomingMessage>,
    >,
    /// A stream event the processor had no room for: the registry keeps state from these, so
    /// it is sent next frame instead of dropped.
    held_stream_event: Option<IncomingMessage>,
    connection_state: Arc<AtomicU8>,
    /// Dropped with the room: tells its thread to stop.
    _alive: tokio::sync::oneshot::Sender<()>,
}

impl LivekitRoom {
    pub fn new(remote_address: String, room_id: String) -> Self {
        Self::new_with_options(remote_address, room_id, true)
    }

    pub fn new_with_options(
        remote_address: String,
        room_id: String,
        #[cfg(feature = "use_voice_chat")] auto_subscribe: bool,
        #[cfg(not(feature = "use_voice_chat"))] _auto_subscribe: bool,
    ) -> Self {
        // Disable auto_subscribe if voice chat is disabled
        #[cfg(not(feature = "use_voice_chat"))]
        let auto_subscribe = false;
        #[cfg(feature = "use_voice_chat")]
        let auto_subscribe = auto_subscribe;
        let room_type = if auto_subscribe {
            "Archipelago/Main"
        } else {
            "Scene"
        };
        tracing::debug!(
            "🔧 Creating {} LiveKit room '{}' with auto_subscribe={}",
            room_type,
            room_id,
            auto_subscribe
        );
        let (sender, receiver_from_thread) = tokio::sync::mpsc::channel(CHANNEL_SIZE);
        let (sender_to_thread, receiver) = tokio::sync::mpsc::channel(CHANNEL_SIZE);

        #[cfg(feature = "use_voice_chat")]
        let (mic_sender_to_thread, mic_receiver) = tokio::sync::mpsc::channel(CHANNEL_SIZE);
        #[cfg(not(feature = "use_voice_chat"))]
        let (_, mic_receiver) = tokio::sync::mpsc::channel(CHANNEL_SIZE);

        let room_id_clone = room_id.clone();
        // Broadcast the realm's lambda URL so other clients can query this peer's profile
        // directly from the same catalyst node, reducing cross-catalyst propagation delays.
        let lambdas_endpoint = {
            let global = DclGlobal::singleton();
            let realm = global.bind().get_realm();
            let url = realm.bind().get_lambda_server_base_url().to_string();
            url
        };
        let connection_state = Arc::new(AtomicU8::new(LK_STATE_CONNECTING));
        let connection_state_for_thread = connection_state.clone();
        let (alive, dropped) = tokio::sync::oneshot::channel();
        let _ = std::thread::Builder::new()
            .name("livekit dcl thread".into())
            .spawn(move || {
                spawn_livekit_task(
                    remote_address,
                    receiver,
                    sender,
                    mic_receiver,
                    room_id_clone,
                    auto_subscribe,
                    lambdas_endpoint,
                    connection_state_for_thread,
                    dropped,
                );
            })
            .unwrap();

        Self {
            sender_to_thread,
            #[cfg(feature = "use_voice_chat")]
            mic_sender_to_thread,
            receiver_from_thread,
            room_id,
            message_processor_sender: None,
            held_stream_event: None,
            connection_state,
            _alive: alive,
        }
    }

    pub fn connection_state_str(&self) -> &'static str {
        match self.connection_state.load(Ordering::Relaxed) {
            LK_STATE_CONNECTED => "connected",
            LK_STATE_RECONNECTING => "reconnecting",
            LK_STATE_DISCONNECTED => "disconnected",
            LK_STATE_REMOVED => "removed",
            _ => "connecting",
        }
    }

    pub fn set_message_processor_sender(
        &mut self,
        sender: tokio::sync::mpsc::Sender<
            crate::comms::adapter::message_processor::IncomingMessage,
        >,
    ) {
        self.message_processor_sender = Some(sender);
    }

    fn _clean(&mut self) {}

    fn _poll(&mut self) -> bool {
        if let Some(processor_sender) = &self.message_processor_sender {
            if let Some(message) = self.held_stream_event.take() {
                if let Err(TrySendError::Full(message)) = processor_sender.try_send(message) {
                    self.held_stream_event = Some(message);
                    return true;
                }
            }
            loop {
                match self.receiver_from_thread.try_recv() {
                    Ok(message) => match processor_sender.try_send(message) {
                        Ok(()) => {}
                        Err(TrySendError::Full(message))
                            if matches!(message.message, MessageType::Stream(_)) =>
                        {
                            self.held_stream_event = Some(message);
                            return true;
                        }
                        Err(err) => {
                            tracing::warn!("Failed to forward message to processor: {}", err);
                        }
                    },
                    Err(tokio::sync::mpsc::error::TryRecvError::Empty) => return true,
                    Err(tokio::sync::mpsc::error::TryRecvError::Disconnected) => return false,
                }
            }
        } else {
            loop {
                match self.receiver_from_thread.try_recv() {
                    Ok(_) => {} // drain
                    Err(tokio::sync::mpsc::error::TryRecvError::Empty) => return true,
                    Err(tokio::sync::mpsc::error::TryRecvError::Disconnected) => return false,
                }
            }
        }
    }

    fn _send_rfc4(&mut self, packet: rfc4::Packet, unreliable: bool) -> bool {
        self._send_rfc4_targeted(packet, unreliable, NetworkMessageRecipient::All)
    }

    fn _send_rfc4_targeted(
        &mut self,
        packet: rfc4::Packet,
        unreliable: bool,
        recipient: NetworkMessageRecipient,
    ) -> bool {
        let mut data: Vec<u8> = Vec::new();
        packet.encode(&mut data).unwrap();

        self.sender_to_thread
            .blocking_send(NetworkMessage {
                data,
                unreliable,
                recipient,
            })
            .is_ok()
    }

    pub fn send_rfc4_targeted(
        &mut self,
        packet: rfc4::Packet,
        unreliable: bool,
        recipient: NetworkMessageRecipient,
    ) -> bool {
        self._send_rfc4_targeted(packet, unreliable, recipient)
    }

    fn _broadcast_voice(&mut self, frame: Vec<i16>) {
        #[cfg(feature = "use_voice_chat")]
        {
            let _ = self.mic_sender_to_thread.blocking_send(frame);
        }
        #[cfg(not(feature = "use_voice_chat"))]
        {
            // Voice chat disabled - drop the frame
            let _ = frame;
        }
    }
}

impl Adapter for LivekitRoom {
    fn poll(&mut self) -> bool {
        self._poll()
    }

    fn clean(&mut self) {
        self._clean();
    }

    // The shared MessageProcessor owns profile changes (see `_on_update_profile`).
    fn change_profile(&mut self, _new_profile: UserProfile) {}

    fn consume_chats(&mut self) -> Vec<(H160, rfc4::Chat)> {
        // Chats are now handled by MessageProcessor
        Vec::new()
    }

    fn send_rfc4(&mut self, packet: rfc4::Packet, unreliable: bool) -> bool {
        self._send_rfc4(packet, unreliable)
    }

    fn broadcast_voice(&mut self, frame: Vec<i16>) {
        self._broadcast_voice(frame);
    }

    fn support_voice_chat(&self) -> bool {
        #[cfg(feature = "use_voice_chat")]
        {
            true
        }
        #[cfg(not(feature = "use_voice_chat"))]
        {
            false
        }
    }

    fn consume_scene_messages(&mut self, _scene_id: &str) -> Vec<(H160, Vec<u8>)> {
        // Scene messages are now handled by MessageProcessor
        Vec::new()
    }

    fn connection_state_str(&self) -> &'static str {
        self.connection_state_str()
    }
}

#[allow(clippy::too_many_arguments)]
fn spawn_livekit_task(
    remote_address: String,
    mut receiver: tokio::sync::mpsc::Receiver<NetworkMessage>,
    sender: tokio::sync::mpsc::Sender<crate::comms::adapter::message_processor::IncomingMessage>,
    mut mic_receiver: tokio::sync::mpsc::Receiver<Vec<i16>>,
    room_id: String,
    auto_subscribe: bool,
    lambdas_endpoint: String,
    connection_state: Arc<AtomicU8>,
    dropped: tokio::sync::oneshot::Receiver<()>,
) {
    let Some((address, token)) = parse_conn_string(&remote_address) else {
        tracing::warn!("invalid livekit connection string for room '{}'", room_id);
        mark_disconnected(&connection_state);
        return;
    };

    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();

    // A handle, not the runtime: tasks must not keep the runtime alive past the room.
    let rt2 = rt.handle().clone();

    let connection_state_in_task = connection_state.clone();
    let task = rt.spawn(async move {
        let connection_state = connection_state_in_task;
        tracing::debug!("🔌 LiveKit connecting - room: '{}', auto_subscribe: {}", room_id, auto_subscribe);
        let connect_result = livekit::prelude::Room::connect(&address, &token, RoomOptions{ auto_subscribe, adaptive_stream: false, dynacast: false, ..Default::default() }).await;

        let (room, mut network_rx) = match connect_result {
            Ok(result) => {
                tracing::debug!("🔌 LiveKit connection successful - room: '{}'", room_id);
                connection_state.store(LK_STATE_CONNECTED, Ordering::Relaxed);
                result
            }
            Err(e) => {
                tracing::warn!("🔌 LiveKit connection failed - room: '{}', error: {:?}", room_id, e);
                // The livekit error chain is opaque across SDK versions (no reliable 401
                // signal), so expired-token detection is NOT done here — ArchipelagoManager
                // counts consecutive never-connected attempts instead and recycles its WS
                // session for a fresh island token at the strike limit.
                mark_disconnected(&connection_state);
                return;
            }
        };

        // Set participant metadata (version, agent, platform, lambdasEndpoint)
        let local_identity = room.local_participant().identity().0.clone();
        {
            let version = DclGlobal::get_version().to_string();
            let metadata = serde_json::json!({
                "dcl_version": version,
                "agent": "godot",
                "platform": "mobile",
                "lambdasEndpoint": lambdas_endpoint,
            }).to_string();

            if let Err(e) = room.local_participant().set_metadata(metadata).await {
                tracing::warn!("Failed to set participant metadata: {:?}", e);
            } else {
                tracing::debug!("Set participant metadata: version={}, agent=godot, platform=mobile, lambdasEndpoint={}", version, lambdas_endpoint);
            }
        }

        // Only initialize microphone if voice chat feature is enabled
        #[cfg(feature = "use_voice_chat")]
        {
            let native_source = NativeAudioSource::new(AudioSourceOptions{
                echo_cancellation: true,
                noise_suppression: true,
                auto_gain_control: true,
            }, 48000, 1, None);
            let mic_track = LocalTrack::Audio(LocalAudioTrack::create_audio_track("mic", RtcAudioSource::Native(native_source.clone())));
            room.local_participant().publish_track(mic_track, TrackPublishOptions{ source: TrackSource::Microphone, ..Default::default() }).await.unwrap();

            rt2.spawn(async move {
                while let Some(data) = mic_receiver.recv().await {
                    let samples_per_channel = data.len() as u32;
                    let res = native_source.capture_frame(&livekit::webrtc::prelude::AudioFrame {
                        data: data.into(),
                        sample_rate: 48000,
                        num_channels: 1,
                        samples_per_channel
                    }).await;

                    if res.is_err() {
                        break;
                    }
                }
            });
        }

        // Drain mic_receiver if voice chat is disabled to prevent blocking
        #[cfg(not(feature = "use_voice_chat"))]
        {
            rt2.spawn(async move {
                while mic_receiver.recv().await.is_some() {
                    // Just drain the channel
                }
            });
        }

        let mut media = RoomMedia::default();
        let send_stream = |event: StreamEvent| {
            let sender = sender.clone();
            let room_id = room_id.clone();
            async move {
                if let Err(e) = sender.send(IncomingMessage {
                    message: MessageType::Stream(event),
                    address: H160::zero(),
                    room_id,
                }).await {
                    tracing::warn!("Failed to send a stream event: {e}");
                }
            }
        };

        'stream: loop {
            tokio::select!(
                incoming = network_rx.recv() => {
                    let Some(incoming) = incoming else {
                        tracing::debug!("🔌 LiveKit session ended - room: '{}', reason: network pipe broken", room_id);
                        break 'stream;
                    };

                    match incoming {
                        livekit::RoomEvent::Connected { participants_with_tracks } => {
                            tracing::debug!("Connected to LiveKit room with {} participants", participants_with_tracks.len());

                            // Announce the stream tracks already in the room and check
                            // metadata from existing participants
                            for (participant, publications) in participants_with_tracks {
                                let identity = participant.identity();
                                let identity_str = identity.0.as_str();
                                for publication in publications {
                                    if let Some(event) = media.published(&participant, publication) {
                                        send_stream(event).await;
                                    }
                                }

                                // Check metadata from existing participants (for version reporting)
                                if let Some(address) = identity_str.as_h160() {
                                    let metadata = participant.metadata();
                                    if !metadata.is_empty() {
                                        tracing::debug!(
                                            "Existing participant {:#x} has metadata: {}",
                                            address,
                                            metadata
                                        );
                                        if let Err(e) = sender.send(IncomingMessage {
                                            message: MessageType::PeerMetadata(metadata),
                                            address,
                                            room_id: room_id.clone(),
                                        }).await {
                                            tracing::warn!("Failed to send PeerMetadata for existing participant: {}", e);
                                        }
                                    }
                                }
                            }
                        }
                        livekit::RoomEvent::TrackPublished { publication, participant } => {
                            // Streams are subscribed only while a screen shows them.
                            if let Some(event) = media.published(&participant, publication) {
                                send_stream(event).await;
                            }
                        }
                        livekit::RoomEvent::TrackUnpublished { publication, .. } => {
                            if let Some(event) = media.unpublished(publication.sid().as_str()) {
                                send_stream(event).await;
                            }
                        }
                        livekit::RoomEvent::DataReceived { payload, participant, .. } => {
                            if participant.is_none() {
                                return;
                            }
                            let participant = participant.unwrap();
                            let identity_str = participant.identity().0.clone();

                            // Resolve address: valid H160 for regular peers, synthetic for
                            // special identities like "authoritative-server"
                            let address = if let Some(addr) = identity_str.as_str().as_h160() {
                                addr
                            } else {
                                H160::from_low_u64_be(1)
                            };

                            let packet = match rfc4::Packet::decode(payload.as_slice()) {
                                Ok(packet) => packet,
                                Err(e) => {
                                    tracing::warn!("unable to parse packet body: {e}");
                                    continue;
                                }
                            };
                            let Some(message) = packet.message else {
                                tracing::debug!("received unknown rfc4 message");
                                continue;
                            };
                            if let Err(e) = sender.send(IncomingMessage {
                                message: MessageType::Rfc4(Rfc4Message {
                                    message,
                                    protocol_version: packet.protocol_version,
                                }),
                                address,
                                room_id: room_id.clone(),
                            }).await {
                                tracing::warn!("app pipe broken ({e}), existing loop");
                                break 'stream;
                            }
                        },
                        livekit::RoomEvent::TrackSubscribed { track, publication, participant } => {
                            if media.subscribed(&rt2, track.clone(), &publication) {
                                continue;
                            }
                            let identity = participant.identity();
                            let identity_str = identity.0.as_str();
                            if let (livekit::track::RemoteTrack::Audio(audio), Some(address)) =
                                (track, identity_str.as_h160())
                            {
                                // Regular participant audio -> voice chat
                                let sender = sender.clone();
                                let room_id_clone = room_id.clone();
                                let identity_owned = identity_str.to_string();
                                rt2.spawn(async move {
                                    let mut x = livekit::webrtc::audio_stream::native::NativeAudioStream::new(audio.rtc_track(), 48000, 1);

                                    tracing::debug!("voice chat audio track from {:?}", identity_owned);

                                    // get first frame to set sample rate
                                    let Some(frame) = x.next().await else {
                                        tracing::warn!("dropped audio track without samples");
                                        return;
                                    };

                                    if let Err(e) = sender.send(IncomingMessage {
                                        message: MessageType::InitVoice(VoiceInitData {
                                            sample_rate: frame.sample_rate,
                                            num_channels: frame.num_channels,
                                            samples_per_channel: frame.samples_per_channel,
                                        }),
                                        address,
                                        room_id: room_id_clone.clone(),
                                    }).await {
                                        tracing::warn!("Failed to send InitVoice message: {}", e);
                                        return;
                                    }

                                    while let Some(frame) = x.next().await {
                                        let frame: livekit::webrtc::prelude::AudioFrame = frame;
                                        match sender.try_send(IncomingMessage {
                                            message: MessageType::VoiceFrame(VoiceFrameData {
                                                data: frame.data.to_vec(),
                                            }),
                                            address,
                                            room_id: room_id_clone.clone(),
                                        }) {
                                            Ok(()) => (),
                                            Err(tokio::sync::mpsc::error::TrySendError::Full(_)) => (),
                                            Err(tokio::sync::mpsc::error::TrySendError::Closed(_)) => {
                                                tracing::warn!("livekit audio receiver dropped, exiting task");
                                                return;
                                            },
                                        }
                                    }

                                    tracing::debug!("audio track ended, exiting task");
                                });
                            }
                        }
                        livekit::RoomEvent::ParticipantConnected(participant) => {
                            let identity_str = participant.identity().0.clone();
                            let address = identity_str.as_str().as_h160()
                                .unwrap_or_else(|| H160::from_low_u64_be(1));
                            tracing::debug!("👋 Participant {} ({:#x}) connected to LiveKit room", identity_str, address);
                            if let Err(e) = sender.send(IncomingMessage {
                                message: MessageType::PeerJoined,
                                address,
                                room_id: room_id.clone(),
                            }).await {
                                tracing::warn!("Failed to send PeerJoined: {}", e);
                            }
                        }
                        livekit::RoomEvent::ParticipantDisconnected(participant) => {
                            let identity_str = participant.identity().0.clone();
                            let address = identity_str.as_str().as_h160()
                                .unwrap_or_else(|| H160::from_low_u64_be(1));
                            tracing::debug!("👋 Participant {} ({:#x}) disconnected from LiveKit room", identity_str, address);
                            if let Err(e) = sender.send(IncomingMessage {
                                message: MessageType::PeerLeft,
                                address,
                                room_id: room_id.clone(),
                            }).await {
                                tracing::warn!("Failed to send PeerLeft: {}", e);
                            }
                        }
                        livekit::RoomEvent::Reconnecting => {
                            tracing::debug!("🔌 LiveKit reconnecting - room: '{}'", room_id);
                            connection_state.store(LK_STATE_RECONNECTING, Ordering::Relaxed);
                        }
                        livekit::RoomEvent::Reconnected => {
                            tracing::debug!("🔌 LiveKit reconnected - room: '{}'", room_id);
                            connection_state.store(LK_STATE_CONNECTED, Ordering::Relaxed);
                        }
                        livekit::RoomEvent::Disconnected { reason } => {
                            // Log LiveKit session end with reason
                            tracing::debug!(
                                "🔌 LiveKit session ended - room: '{}', reason: {:?}",
                                room_id,
                                reason
                            );

                            let disconnect_reason = disconnect_reason(reason, &room_id);
                            if disconnect_reason == super::message_processor::DisconnectReason::IslandRemoved {
                                connection_state.store(LK_STATE_REMOVED, Ordering::Relaxed);
                            } else {
                                mark_disconnected(&connection_state);
                            }

                            if let Err(e) = sender.send(IncomingMessage {
                                message: MessageType::Disconnected(disconnect_reason),
                                address: H160::zero(),
                                room_id: room_id.clone(),
                            }).await {
                                tracing::warn!("Failed to send Disconnected: {}", e);
                            }
                            break 'stream;
                        }
                        livekit::RoomEvent::RoomMetadataChanged { metadata, .. } => {
                            tracing::debug!("Room metadata changed: {}", metadata);
                            if let Err(e) = sender.send(IncomingMessage {
                                message: MessageType::RoomMetadataChanged(metadata),
                                address: H160::zero(),
                                room_id: room_id.clone(),
                            }).await {
                                tracing::warn!("Failed to send RoomMetadataChanged: {}", e);
                            }
                        }
                        livekit::RoomEvent::ParticipantMetadataChanged { participant, metadata, .. } => {
                            let identity_str = participant.identity().0.clone();

                            // Skip local participant's own metadata changes
                            if identity_str == local_identity {
                                continue;
                            }

                            // Handle metadata changes from remote participants (version reporting for staging/dev)
                            if let Some(address) = identity_str.as_str().as_h160() {
                                tracing::debug!(
                                    "Received metadata from {:#x}: {}",
                                    address,
                                    metadata
                                );
                                if let Err(e) = sender.send(IncomingMessage {
                                    message: MessageType::PeerMetadata(metadata),
                                    address,
                                    room_id: room_id.clone(),
                                }).await {
                                    tracing::warn!("Failed to send PeerMetadata message: {}", e);
                                }
                            }
                        }
                        livekit::RoomEvent::TrackMuted { participant: _, publication } => {
                            if let Some(event) = media.muted(publication.sid().as_str(), true) {
                                send_stream(event).await;
                            }
                        }
                        livekit::RoomEvent::TrackUnmuted { participant: _, publication } => {
                            if let Some(event) = media.muted(publication.sid().as_str(), false) {
                                send_stream(event).await;
                            }
                        }
                        livekit::RoomEvent::TrackUnsubscribed { publication, participant, .. } => {
                            media.unsubscribed(&participant, publication.sid().as_str());
                        }
                        livekit::RoomEvent::ActiveSpeakersChanged { speakers } => {
                            let identities: Vec<String> = speakers
                                .iter()
                                .map(|p| p.identity().0.clone())
                                .collect();
                            send_stream(StreamEvent::ActiveSpeakers(identities)).await;
                        }
                        _ => { tracing::debug!("Event: {:?}", incoming); }
                    };
                }
                command = media.next_command() => {
                    if let Some(command) = command {
                        media.command(&rt2, command);
                    }
                }
                outgoing = receiver.recv() => {
                    let Some(outgoing) = outgoing else {
                        tracing::debug!("🔌 LiveKit session ended - room: '{}', reason: app pipe broken", room_id);
                        break 'stream;
                    };

                    let reliable = !outgoing.unreliable;
                    let destination_identities = match outgoing.recipient {
                        NetworkMessageRecipient::All => Vec::new(),
                        NetworkMessageRecipient::Peer(address) => {
                            vec![ParticipantIdentity(format!("{address:#x}"))]
                        }
                        NetworkMessageRecipient::AuthServer => {
                            vec![ParticipantIdentity("authoritative-server".to_string())]
                        }
                    };

                    if let Err(e) = room.local_participant().publish_data(DataPacket {
                        payload: outgoing.data,
                        reliable,
                        destination_identities,
                        ..Default::default()
                    }).await {
                        tracing::debug!("outgoing failed: {e}; not exiting loop though since it often fails at least once or twice at the start...");
                        // break 'stream;
                    };
                }
            );
        }

        tracing::debug!("🔌 LiveKit room closing - room: '{}'", room_id);
        mark_disconnected(&connection_state);
        if let Err(e) = room.close().await {
            tracing::warn!("🔌 LiveKit room.close() failed - room: '{}', error: {}", room_id, e);
        }
    });

    rt.block_on(async move {
        let mut task = task;
        tokio::select! {
            _ = &mut task => {}
            _ = dropped => {
                // A room still joining or resuming would reach the server once the network is
                // back and evict the player's next session (DuplicateIdentity): after the grace,
                // shutting the runtime down cancels it and the SDK's reconnect loop with it.
                let _ = tokio::time::timeout(CLOSE_GRACE, &mut task).await;
            }
        }
    });
    rt.shutdown_background();
    // Covers a panicked/aborted task too — anyone still holding the handle sees disconnected
    mark_disconnected(&connection_state);
}

#[cfg(target_os = "android")]
pub mod android {
    use jni::{
        sys::{jint, JNI_VERSION_1_6},
        JavaVM,
    };
    use std::ffi::c_void;

    #[allow(non_snake_case)]
    #[no_mangle]
    pub extern "C" fn JNI_OnLoad(vm: JavaVM, _: *mut c_void) -> jint {
        tracing::debug!("Initializing JNI_OnLoad");
        livekit::webrtc::android::initialize_android(&vm);
        JNI_VERSION_1_6
    }

    #[allow(non_snake_case)]
    #[no_mangle]
    pub extern "C" fn Java_org_webrtc_LibaomAv1Decoder_nativeIsSupported() -> bool {
        tracing::debug!("nativeIsSupported");
        true
    }
}

#[cfg(test)]
mod tests {
    use super::parse_conn_string;

    #[test]
    fn parse_conn_string_keeps_host_and_extracts_token() {
        let (address, token) =
            parse_conn_string("wss://dcl.livekit.cloud?access_token=abc123").unwrap();
        assert_eq!(address, "wss://dcl.livekit.cloud/");
        assert_eq!(token, "abc123");
    }

    #[test]
    fn parse_conn_string_preserves_explicit_port() {
        let (address, token) = parse_conn_string("ws://127.0.0.1:7880?access_token=tok").unwrap();
        assert_eq!(address, "ws://127.0.0.1:7880/");
        assert_eq!(token, "tok");
    }

    #[test]
    fn parse_conn_string_finds_token_after_other_params() {
        let (_, token) = parse_conn_string("wss://example.com?foo=bar&access_token=tok2").unwrap();
        assert_eq!(token, "tok2");
    }

    #[test]
    fn parse_conn_string_without_token_yields_empty_token() {
        let (address, token) = parse_conn_string("wss://example.com/path").unwrap();
        assert_eq!(address, "wss://example.com/path");
        assert_eq!(token, "");
    }

    #[test]
    fn parse_conn_string_rejects_invalid_uri() {
        assert!(parse_conn_string("not a uri at all ::").is_none());
    }
}

#[cfg(test)]
mod disconnect_tests {
    use super::*;
    use crate::comms::adapter::message_processor::DisconnectReason;

    #[test]
    fn only_island_participant_removal_waits_for_pulse() {
        assert_eq!(
            disconnect_reason(
                livekit::DisconnectReason::ParticipantRemoved,
                "archipelago-livekit-C1"
            ),
            DisconnectReason::IslandRemoved
        );
        assert_eq!(
            disconnect_reason(livekit::DisconnectReason::ParticipantRemoved, "scene-test"),
            DisconnectReason::Kicked
        );
        assert_eq!(
            disconnect_reason(livekit::DisconnectReason::ParticipantRemoved, "main"),
            DisconnectReason::Kicked
        );
        assert_eq!(
            disconnect_reason(livekit::DisconnectReason::DuplicateIdentity, "scene-test"),
            DisconnectReason::DuplicateIdentity
        );
    }

    #[test]
    fn removed_state_survives_thread_cleanup() {
        let state = AtomicU8::new(LK_STATE_REMOVED);
        mark_disconnected(&state);
        assert_eq!(state.load(Ordering::Relaxed), LK_STATE_REMOVED);
        let state = AtomicU8::new(LK_STATE_CONNECTED);
        mark_disconnected(&state);
        assert_eq!(state.load(Ordering::Relaxed), LK_STATE_DISCONNECTED);
    }
}
