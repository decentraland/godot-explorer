use std::{
    collections::{HashMap, HashSet},
    hash::Hash,
    time::{Duration, Instant},
};

use ethers_core::types::H160;

use crate::{auth::wallet::AsH160, comms::sink::SceneSink, dcl::scene_apis::ActiveVideoStream};

use super::{
    audio_ring::AudioRing, frame_slot::FrameSlot, MediaKind, MediaSink, StreamEvent,
    StreamPublication, StreamSource, TrackControl, VideoTrackSourceKind, CURRENT_STREAM,
    LIVEKIT_VIDEO_SCHEME,
};

/// Participants whose identity starts with this prefix are authoritative video sources (slides /
/// playback bots) and always hold the stream.
const PRESENTATION_BOT_IDENTITY_PREFIX: &str = "presentation-bot:";

/// Minimum hold before the stream may follow a new active speaker, preventing flicker during
/// rapid speaker changes (mirrors unity-explorer).
const MIN_SPEAKER_HOLD: Duration = Duration::from_millis(1500);

const STATS_LOG_INTERVAL: Duration = Duration::from_secs(10);

/// What the `livekit-video://` screens in the player's scene show.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct StreamDemand {
    pub sources: HashSet<StreamSource>,
    /// Stream audio volume: the loudest of those screens, 0 to 1.
    pub volume: f32,
}

/// A track is keyed by its room too: one LiveKit room can be joined twice (main and scene room).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct TrackKey {
    room: String,
    sid: String,
}

struct Track {
    identity: String,
    /// Wallet address when the identity is one (for the block list).
    identity_h160: Option<H160>,
    kind: MediaKind,
    source: VideoTrackSourceKind,
    muted: bool,
    /// Announcement order: "first available" tie-breaker in selection.
    order: u64,
    control: TrackControl,
}

/// The stream tracks of every room, what the screens show, and the subscriptions that feeds.
pub struct StreamRegistry {
    tracks: HashMap<TrackKey, Track>,
    next_order: u64,
    active_speakers: Vec<String>,
    /// The track `livekit-video://current-stream` shows.
    selected: Option<TrackKey>,
    switched_at: Instant,
    subscribed: HashMap<TrackKey, MediaSink>,
    /// Sources a track backs, as last told to the screens.
    live: HashSet<StreamSource>,
    audio_playing: HashSet<String>,
    last_stats_log: Instant,
}

impl Default for StreamRegistry {
    fn default() -> Self {
        Self {
            tracks: HashMap::new(),
            next_order: 0,
            active_speakers: Vec::new(),
            selected: None,
            switched_at: Instant::now(),
            subscribed: HashMap::new(),
            live: HashSet::new(),
            audio_playing: HashSet::new(),
            last_stats_log: Instant::now(),
        }
    }
}

impl StreamRegistry {
    pub fn handle(&mut self, room: &str, event: StreamEvent) {
        match event {
            StreamEvent::Published(publication) => self.published(room, publication),
            StreamEvent::Unpublished { sid } => {
                let key = TrackKey {
                    room: room.to_string(),
                    sid,
                };
                if let Some(track) = self.tracks.remove(&key) {
                    tracing::debug!(
                        "livekit stream: {:?} track {} of '{}' gone",
                        track.kind,
                        key.sid,
                        track.identity
                    );
                }
                // The room dropped its subscription with the track.
                self.subscribed.remove(&key);
            }
            StreamEvent::Muted { sid, muted } => {
                if let Some(track) = self.tracks.get_mut(&TrackKey {
                    room: room.to_string(),
                    sid,
                }) {
                    track.muted = muted;
                }
            }
            StreamEvent::ActiveSpeakers(speakers) => self.active_speakers = speakers,
        }
    }

    fn published(&mut self, room: &str, publication: StreamPublication) {
        let key = TrackKey {
            room: room.to_string(),
            sid: publication.sid,
        };
        tracing::debug!(
            "livekit stream: {:?} track {} ({:?}) published by '{}'",
            publication.kind,
            key.sid,
            publication.source,
            publication.identity
        );
        let order = match self.tracks.get(&key) {
            Some(known) => {
                // A new connection to the same room: the old one's subscription went with it.
                if !known.control.same_room(&publication.control) {
                    self.subscribed.remove(&key);
                }
                known.order
            }
            None => {
                self.next_order += 1;
                self.next_order
            }
        };
        self.tracks.insert(
            key,
            Track {
                identity_h160: publication.identity.as_str().as_h160(),
                identity: publication.identity,
                kind: publication.kind,
                source: publication.source,
                muted: publication.muted,
                order,
                control: publication.control,
            },
        );
    }

    /// Runs once per frame: follows what the screens show, subscribes exactly the tracks they
    /// need and hands the screens the newest frame and the audio.
    pub fn tick(&mut self, now: Instant, blocked: &HashSet<H160>, output: &mut dyn SceneSink) {
        // A closed room took its tracks with it.
        self.tracks.retain(|_, track| !track.control.is_closed());
        self.subscribed
            .retain(|key, _| self.tracks.contains_key(key));

        let demand = output.stream_demand();
        self.reselect(now, blocked);

        let shown: Vec<(StreamSource, TrackKey)> = demand
            .sources
            .iter()
            .filter_map(|source| Some((source.clone(), self.resolve(source, blocked)?)))
            .collect();
        let mut wanted: HashSet<TrackKey> = shown.iter().map(|(_, key)| key.clone()).collect();
        if !demand.sources.is_empty() {
            // Every streamer is heard while a screen shows the stream: a Cast can have several
            // presenters, and the audio of one without video (#4002 in dcl-one) still plays.
            // A track seen through two connections to one room plays once.
            let mut audio: HashMap<&str, (u64, &TrackKey)> = HashMap::new();
            for (key, track) in &self.tracks {
                if track.kind != MediaKind::Audio || is_blocked(track, blocked) {
                    continue;
                }
                let first = audio.entry(&key.sid).or_insert((track.order, key));
                if track.order < first.0 {
                    *first = (track.order, key);
                }
            }
            wanted.extend(audio.into_values().map(|(_, key)| key.clone()));
        }
        self.sync_subscriptions(&wanted);

        let live: HashSet<StreamSource> = shown.iter().map(|(source, _)| source.clone()).collect();
        for source in self.live.difference(&live) {
            output.set_stream_live(source, false);
        }
        for source in live.difference(&self.live) {
            output.set_stream_live(source, true);
        }
        self.live = live;

        // A track shown through two urls (current-stream and its own) gets each frame on both.
        let mut sources_by_track: HashMap<&TrackKey, Vec<&StreamSource>> = HashMap::new();
        for (source, key) in &shown {
            sources_by_track.entry(key).or_default().push(source);
        }
        for (key, sources) in sources_by_track {
            let Some(MediaSink::Video(slot)) = self.subscribed.get(key) else {
                continue;
            };
            let Some(frame) = slot.take() else {
                continue;
            };
            let (last, others) = sources.split_last().expect("a shown track has a source");
            for source in others {
                let buffer = output.show_stream_frame(source, frame.clone());
                slot.recycle(buffer);
            }
            let buffer = output.show_stream_frame(last, frame);
            slot.recycle(buffer);
        }

        let mut audio_playing = HashSet::new();
        for (key, sink) in &self.subscribed {
            if let MediaSink::Audio(ring) = sink {
                output.play_stream_audio(&key.sid, ring, demand.volume);
                audio_playing.insert(key.sid.clone());
            }
        }
        for sid in self.audio_playing.difference(&audio_playing) {
            output.stop_stream_audio(sid);
        }
        self.audio_playing = audio_playing;

        if now.duration_since(self.last_stats_log) >= STATS_LOG_INTERVAL {
            self.last_stats_log = now;
            self.log_stats();
        }
    }

    /// The track a source shows, if any.
    fn resolve(&self, source: &StreamSource, blocked: &HashSet<H160>) -> Option<TrackKey> {
        match source {
            StreamSource::Current => self.selected.clone(),
            StreamSource::Track { identity, sid } => self
                .tracks
                .iter()
                .filter(|(key, track)| {
                    key.sid == *sid
                        && track.identity == *identity
                        && track.kind == MediaKind::Video
                        && !is_blocked(track, blocked)
                })
                .min_by_key(|(_, track)| track.order)
                .map(|(key, _)| key.clone()),
        }
    }

    /// Re-runs stream selection. Switching resets the speaker-hold timer (mirrors unity-explorer's
    /// debounce).
    fn reselect(&mut self, now: Instant, blocked: &HashSet<H160>) {
        let candidates: HashMap<TrackKey, VideoCandidate> = self
            .tracks
            .iter()
            .filter(|(_, track)| track.kind == MediaKind::Video && !is_blocked(track, blocked))
            .map(|(key, track)| {
                (
                    key.clone(),
                    VideoCandidate {
                        identity: track.identity.clone(),
                        source: track.source,
                        muted: track.muted,
                        order: track.order,
                    },
                )
            })
            .collect();
        let hold_elapsed = now.duration_since(self.switched_at) >= MIN_SPEAKER_HOLD;
        let next = best_video_track(
            &candidates,
            self.selected.as_ref(),
            &self.active_speakers,
            hold_elapsed,
        );
        if next != self.selected {
            tracing::debug!(
                "livekit stream: current-stream {:?} → {:?}",
                self.selected.as_ref().map(|key| &key.sid),
                next.as_ref()
                    .and_then(|key| self.tracks.get(key))
                    .map(|track| (&track.identity, track.source))
            );
            self.selected = next;
            self.switched_at = now;
        }
    }

    fn sync_subscriptions(&mut self, wanted: &HashSet<TrackKey>) {
        let tracks = &self.tracks;
        self.subscribed.retain(|key, _| {
            let keep = wanted.contains(key);
            if !keep {
                if let Some(track) = tracks.get(key) {
                    tracing::debug!("livekit stream: unsubscribe {:?} {}", track.kind, key.sid);
                    track.control.unsubscribe(&key.sid);
                }
            }
            keep
        });
        for key in wanted {
            if self.subscribed.contains_key(key) {
                continue;
            }
            let Some(track) = self.tracks.get(key) else {
                continue;
            };
            let sink = match track.kind {
                MediaKind::Video => MediaSink::Video(FrameSlot::default()),
                MediaKind::Audio => MediaSink::Audio(AudioRing::default()),
            };
            tracing::debug!(
                "livekit stream: subscribe {:?} {} of '{}'",
                track.kind,
                key.sid,
                track.identity
            );
            track.control.subscribe(&key.sid, sink.clone());
            self.subscribed.insert(key.clone(), sink);
        }
    }

    fn log_stats(&self) {
        if self.tracks.is_empty() {
            return;
        }
        let selected = self
            .selected
            .as_ref()
            .and_then(|key| self.tracks.get(key))
            .map(|track| track.identity.as_str());
        tracing::debug!(
            "livekit stream: {} tracks, current-stream {:?}, shown {:?}",
            self.tracks.len(),
            selected,
            self.live
        );
        for (key, sink) in &self.subscribed {
            match sink {
                MediaSink::Video(slot) => {
                    tracing::debug!("livekit stream: video {} {:?}", key.sid, slot.stats())
                }
                MediaSink::Audio(ring) => {
                    tracing::debug!("livekit stream: audio {} {:?}", key.sid, ring.stats())
                }
            }
        }
    }

    /// `getActiveVideoStreams`: `current-stream` (when a track is picked) and then every video
    /// track by its own url, oldest first.
    pub fn active_video_streams(&self, blocked: &HashSet<H160>) -> Vec<ActiveVideoStream> {
        let row = |track: &Track, track_sid: String| ActiveVideoStream {
            identity: track.identity.clone(),
            track_sid,
            source_type: match track.source {
                VideoTrackSourceKind::Unknown => 0,
                VideoTrackSourceKind::Camera => 1,
                VideoTrackSourceKind::Screenshare => 2,
            },
        };
        let mut tracks: Vec<_> = self
            .tracks
            .iter()
            .filter(|(_, track)| track.kind == MediaKind::Video && !is_blocked(track, blocked))
            .collect();
        tracks.sort_by_key(|(_, track)| track.order);
        let mut listed = HashSet::new();
        tracks.retain(|(key, _)| listed.insert(&key.sid));
        let current = self
            .selected
            .as_ref()
            .and_then(|key| self.tracks.get(key))
            .filter(|track| !is_blocked(track, blocked))
            .map(|track| row(track, format!("{LIVEKIT_VIDEO_SCHEME}{CURRENT_STREAM}")));
        current
            .into_iter()
            .chain(
                tracks.into_iter().map(|(key, track)| {
                    row(track, StreamSource::track_url(&track.identity, &key.sid))
                }),
            )
            .collect()
    }
}

fn is_blocked(track: &Track, blocked: &HashSet<H160>) -> bool {
    track
        .identity_h160
        .is_some_and(|address| blocked.contains(&address))
}

struct VideoCandidate {
    identity: String,
    source: VideoTrackSourceKind,
    muted: bool,
    order: u64,
}

/// Pick the video track `livekit-video://current-stream` shows. Mirror of unity-explorer
/// `LivekitPlayer.BestFollowCandidate`/`BestInitialVideoKey`: presentation bot → unmuted screen
/// share → dominant active speaker with a video track (only once the hold elapsed; the current
/// speaker keeps it) → keep the current track → first available.
fn best_video_track<K: Clone + Eq + Hash>(
    tracks: &HashMap<K, VideoCandidate>,
    current: Option<&K>,
    active_speakers: &[String],
    hold_elapsed: bool,
) -> Option<K> {
    let first_by_order = |mut candidates: Vec<(&K, &VideoCandidate)>| -> Option<K> {
        candidates.sort_by_key(|(_, info)| info.order);
        candidates.first().map(|(key, _)| (*key).clone())
    };

    let bots: Vec<_> = tracks
        .iter()
        .filter(|(_, info)| info.identity.starts_with(PRESENTATION_BOT_IDENTITY_PREFIX))
        .collect();
    if let Some(key) = first_by_order(bots) {
        return Some(key);
    }

    // A muted (paused) share falls through so video follows speakers until it resumes.
    let shares: Vec<_> = tracks
        .iter()
        .filter(|(_, info)| info.source == VideoTrackSourceKind::Screenshare && !info.muted)
        .collect();
    if let Some(key) = first_by_order(shares) {
        return Some(key);
    }

    let current_identity = current
        .and_then(|key| tracks.get(key))
        .map(|info| info.identity.as_str());
    if hold_elapsed {
        for speaker in active_speakers {
            if Some(speaker.as_str()) == current_identity {
                break; // the current source is the dominant speaker — keep it
            }
            let speaker_tracks: Vec<_> = tracks
                .iter()
                .filter(|(_, info)| info.identity == *speaker)
                .collect();
            if let Some(key) = first_by_order(speaker_tracks) {
                return Some(key);
            }
        }
    }

    if let Some(key) = current {
        if tracks.contains_key(key) {
            return Some(key.clone());
        }
    }

    first_by_order(tracks.iter().collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::comms::livestream::{frame_slot::RgbaFrame, MediaControl};
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

    // --- best_video_track: mirror of unity-explorer LivekitPlayer selection ---

    fn track(
        identity: &str,
        source: VideoTrackSourceKind,
        muted: bool,
        order: u64,
    ) -> VideoCandidate {
        VideoCandidate {
            identity: identity.to_string(),
            source,
            muted,
            order,
        }
    }

    fn tracks(entries: Vec<(&str, VideoCandidate)>) -> HashMap<String, VideoCandidate> {
        entries
            .into_iter()
            .map(|(sid, info)| (sid.to_string(), info))
            .collect()
    }

    #[test]
    fn presentation_bot_outranks_screenshare_and_camera() {
        let map = tracks(vec![
            (
                "cam",
                track("0xaaaa", VideoTrackSourceKind::Camera, false, 0),
            ),
            (
                "share",
                track("stream:p:1", VideoTrackSourceKind::Screenshare, false, 1),
            ),
            (
                "bot",
                track("presentation-bot:r", VideoTrackSourceKind::Camera, false, 2),
            ),
        ]);
        assert_eq!(
            best_video_track(&map, None, &[], true),
            Some("bot".to_string())
        );
    }

    #[test]
    fn screenshare_outranks_camera_but_muted_share_is_skipped() {
        let map = tracks(vec![
            (
                "cam",
                track("0xaaaa", VideoTrackSourceKind::Camera, false, 0),
            ),
            (
                "share",
                track("stream:p:1", VideoTrackSourceKind::Screenshare, false, 1),
            ),
        ]);
        assert_eq!(
            best_video_track(&map, None, &[], true),
            Some("share".to_string())
        );

        let map = tracks(vec![
            (
                "cam",
                track("0xaaaa", VideoTrackSourceKind::Camera, false, 0),
            ),
            (
                "share",
                track("stream:p:1", VideoTrackSourceKind::Screenshare, true, 1),
            ),
        ]);
        assert_eq!(
            best_video_track(&map, None, &[], true),
            Some("cam".to_string())
        );
    }

    #[test]
    fn follows_dominant_active_speaker_with_video_after_hold() {
        let map = tracks(vec![
            (
                "cam_a",
                track("0xaaaa", VideoTrackSourceKind::Camera, false, 0),
            ),
            (
                "cam_b",
                track("0xbbbb", VideoTrackSourceKind::Camera, false, 1),
            ),
        ]);
        let speakers = vec!["0xbbbb".to_string()];
        assert_eq!(
            best_video_track(&map, Some(&"cam_a".to_string()), &speakers, true),
            Some("cam_b".to_string())
        );
        // Hold not elapsed: stays on the current track.
        assert_eq!(
            best_video_track(&map, Some(&"cam_a".to_string()), &speakers, false),
            Some("cam_a".to_string())
        );
    }

    #[test]
    fn keeps_current_when_dominant_speaker_is_already_playing() {
        let map = tracks(vec![
            (
                "cam_a",
                track("0xaaaa", VideoTrackSourceKind::Camera, false, 0),
            ),
            (
                "cam_b",
                track("0xbbbb", VideoTrackSourceKind::Camera, false, 1),
            ),
        ]);
        // Current speaker is dominant; the runner-up must NOT steal the stream.
        let speakers = vec!["0xaaaa".to_string(), "0xbbbb".to_string()];
        assert_eq!(
            best_video_track(&map, Some(&"cam_a".to_string()), &speakers, true),
            Some("cam_a".to_string())
        );
    }

    #[test]
    fn speaker_without_video_falls_through_to_next_speaker() {
        let map = tracks(vec![(
            "cam_b",
            track("0xbbbb", VideoTrackSourceKind::Camera, false, 0),
        )]);
        let speakers = vec!["0xcccc".to_string(), "0xbbbb".to_string()];
        assert_eq!(
            best_video_track(&map, None, &speakers, true),
            Some("cam_b".to_string())
        );
    }

    #[test]
    fn falls_back_to_first_available_when_current_track_died() {
        let map = tracks(vec![
            (
                "cam_b",
                track("0xbbbb", VideoTrackSourceKind::Camera, false, 5),
            ),
            (
                "cam_c",
                track("0xcccc", VideoTrackSourceKind::Camera, false, 2),
            ),
        ]);
        assert_eq!(
            best_video_track(&map, Some(&"dead_sid".to_string()), &[], true),
            Some("cam_c".to_string())
        );
    }

    #[test]
    fn no_tracks_yields_none() {
        let map: HashMap<String, VideoCandidate> = HashMap::new();
        assert_eq!(best_video_track(&map, None, &[], true), None);
    }

    // --- the registry against fake screens ---

    #[derive(Default)]
    struct Screens {
        demand: StreamDemand,
        live: HashMap<StreamSource, bool>,
        frames: Vec<(StreamSource, Vec<u8>)>,
        audio: HashMap<String, f32>,
    }

    impl SceneSink for Screens {
        fn stream_demand(&mut self) -> StreamDemand {
            self.demand.clone()
        }
        fn show_stream_frame(&mut self, source: &StreamSource, frame: RgbaFrame) -> Vec<u8> {
            self.frames.push((source.clone(), frame.data.clone()));
            frame.data
        }
        fn set_stream_live(&mut self, source: &StreamSource, live: bool) {
            self.live.insert(source.clone(), live);
        }
        fn play_stream_audio(&mut self, track_sid: &str, _audio: &AudioRing, volume: f32) {
            self.audio.insert(track_sid.to_string(), volume);
        }
        fn stop_stream_audio(&mut self, track_sid: &str) {
            self.audio.remove(track_sid);
        }
    }

    struct Room {
        id: &'static str,
        control: TrackControl,
        commands: UnboundedReceiver<MediaControl>,
    }

    impl Room {
        fn new() -> Self {
            Self::with_id("room")
        }

        /// A connection under `id`: two connections to one LiveKit room have different ids, and
        /// a reconnection keeps its id.
        fn with_id(id: &'static str) -> Self {
            let (sender, commands) = unbounded_channel();
            Self {
                id,
                control: TrackControl::new(sender),
                commands,
            }
        }

        fn publish(
            &self,
            registry: &mut StreamRegistry,
            sid: &str,
            identity: &str,
            kind: MediaKind,
            source: VideoTrackSourceKind,
        ) {
            registry.handle(
                self.id,
                StreamEvent::Published(StreamPublication {
                    sid: sid.to_string(),
                    identity: identity.to_string(),
                    kind,
                    source,
                    muted: false,
                    control: self.control.clone(),
                }),
            );
        }

        /// The commands since the last call: `+sid` subscribe, `-sid` unsubscribe. A subscribed
        /// video sink is kept to write frames into.
        fn commands(&mut self, sinks: &mut HashMap<String, MediaSink>) -> Vec<String> {
            let mut commands = Vec::new();
            while let Ok(command) = self.commands.try_recv() {
                match command {
                    MediaControl::Subscribe { sid, sink } => {
                        commands.push(format!("+{sid}"));
                        sinks.insert(sid, sink);
                    }
                    MediaControl::Unsubscribe { sid } => {
                        commands.push(format!("-{sid}"));
                        sinks.remove(&sid);
                    }
                }
            }
            commands.sort();
            commands
        }
    }

    fn showing(sources: &[StreamSource], volume: f32) -> StreamDemand {
        StreamDemand {
            sources: sources.iter().cloned().collect(),
            volume,
        }
    }

    fn write_frame(sinks: &HashMap<String, MediaSink>, sid: &str, value: u8) {
        let Some(MediaSink::Video(slot)) = sinks.get(sid) else {
            panic!("{sid} is not a subscribed video track");
        };
        let mut data = slot.buffer(4);
        data.fill(value);
        slot.publish(RgbaFrame {
            width: 1,
            height: 1,
            data,
        });
    }

    #[test]
    fn nothing_is_subscribed_while_no_screen_shows_the_stream() {
        let mut registry = StreamRegistry::default();
        let mut room = Room::new();
        let mut sinks = HashMap::new();
        room.publish(
            &mut registry,
            "cam",
            "stream:p:1",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        room.publish(
            &mut registry,
            "mic",
            "stream:p:1",
            MediaKind::Audio,
            VideoTrackSourceKind::Unknown,
        );
        let mut screens = Screens::default();
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        assert!(room.commands(&mut sinks).is_empty());
        assert!(screens.live.is_empty());
    }

    #[test]
    fn a_screen_subscribes_the_picked_video_and_every_streamer_audio() {
        let mut registry = StreamRegistry::default();
        let mut room = Room::new();
        let mut sinks = HashMap::new();
        room.publish(
            &mut registry,
            "cam",
            "stream:p:1",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        room.publish(
            &mut registry,
            "cam2",
            "stream:p:2",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        room.publish(
            &mut registry,
            "mic",
            "stream:p:1",
            MediaKind::Audio,
            VideoTrackSourceKind::Unknown,
        );
        room.publish(
            &mut registry,
            "mic2",
            "stream:p:2",
            MediaKind::Audio,
            VideoTrackSourceKind::Unknown,
        );
        let mut screens = Screens {
            demand: showing(&[StreamSource::Current], 0.5),
            ..Default::default()
        };
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        assert_eq!(room.commands(&mut sinks), vec!["+cam", "+mic", "+mic2"]);
        assert_eq!(screens.live.get(&StreamSource::Current), Some(&true));
        assert_eq!(screens.audio.get("mic"), Some(&0.5));
        assert_eq!(screens.audio.get("mic2"), Some(&0.5));

        // The last screen goes: everything is unsubscribed and the stream goes black.
        screens.demand = StreamDemand::default();
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        assert_eq!(room.commands(&mut sinks), vec!["-cam", "-mic", "-mic2"]);
        assert_eq!(screens.live.get(&StreamSource::Current), Some(&false));
        assert!(screens.audio.is_empty());
    }

    #[test]
    fn only_the_newest_frame_reaches_the_screens() {
        let mut registry = StreamRegistry::default();
        let mut room = Room::new();
        let mut sinks = HashMap::new();
        room.publish(
            &mut registry,
            "cam",
            "stream:p:1",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        let mut screens = Screens {
            demand: showing(&[StreamSource::Current], 1.0),
            ..Default::default()
        };
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        room.commands(&mut sinks);
        for value in 1..=3 {
            write_frame(&sinks, "cam", value);
        }
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        assert_eq!(screens.frames, vec![(StreamSource::Current, vec![3; 4])]);
    }

    #[test]
    fn a_track_shown_through_two_urls_gets_every_frame_on_both() {
        let mut registry = StreamRegistry::default();
        let mut room = Room::new();
        let mut sinks = HashMap::new();
        room.publish(
            &mut registry,
            "cam",
            "stream:p:1",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        let named = StreamSource::Track {
            identity: "stream:p:1".into(),
            sid: "cam".into(),
        };
        let mut screens = Screens {
            demand: showing(&[StreamSource::Current, named.clone()], 1.0),
            ..Default::default()
        };
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        assert_eq!(room.commands(&mut sinks), vec!["+cam"]);
        for value in 1..=2 {
            write_frame(&sinks, "cam", value);
            registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        }
        for source in [StreamSource::Current, named] {
            let frames: Vec<u8> = screens
                .frames
                .iter()
                .filter(|(shown, _)| *shown == source)
                .map(|(_, data)| data[0])
                .collect();
            assert_eq!(frames, vec![1, 2], "{source:?}");
        }
    }

    #[test]
    fn the_stream_goes_black_when_its_track_ends_but_not_on_a_switch() {
        let mut registry = StreamRegistry::default();
        let mut room = Room::new();
        let mut sinks = HashMap::new();
        room.publish(
            &mut registry,
            "cam",
            "stream:p:1",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        let mut screens = Screens {
            demand: showing(&[StreamSource::Current], 1.0),
            ..Default::default()
        };
        let now = Instant::now();
        registry.tick(now, &HashSet::new(), &mut screens);
        room.commands(&mut sinks);
        screens.live.clear();

        // A screen share takes over: the picture stays until the share draws.
        room.publish(
            &mut registry,
            "share",
            "stream:p:2",
            MediaKind::Video,
            VideoTrackSourceKind::Screenshare,
        );
        registry.tick(now, &HashSet::new(), &mut screens);
        assert_eq!(room.commands(&mut sinks), vec!["+share", "-cam"]);
        assert!(screens.live.is_empty());

        // The cam is still there: the stream falls back to it when the share ends.
        registry.handle(
            "room",
            StreamEvent::Unpublished {
                sid: "share".into(),
            },
        );
        registry.tick(now, &HashSet::new(), &mut screens);
        assert_eq!(room.commands(&mut sinks), vec!["+cam"]);
        assert!(screens.live.is_empty());

        registry.handle("room", StreamEvent::Unpublished { sid: "cam".into() });
        registry.tick(now, &HashSet::new(), &mut screens);
        assert_eq!(screens.live.get(&StreamSource::Current), Some(&false));
    }

    #[test]
    fn a_named_track_is_shown_and_subscribed_on_its_own() {
        let mut registry = StreamRegistry::default();
        let mut room = Room::new();
        let mut sinks = HashMap::new();
        room.publish(
            &mut registry,
            "cam",
            "stream:p:1",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        room.publish(
            &mut registry,
            "cam2",
            "stream:p:2",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        let named = StreamSource::Track {
            identity: "stream:p:2".into(),
            sid: "cam2".into(),
        };
        let wrong_identity = StreamSource::Track {
            identity: "stream:p:1".into(),
            sid: "cam2".into(),
        };
        let mut screens = Screens {
            demand: showing(&[named.clone(), wrong_identity.clone()], 1.0),
            ..Default::default()
        };
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        assert_eq!(room.commands(&mut sinks), vec!["+cam2"]);
        assert_eq!(screens.live.get(&named), Some(&true));
        assert_eq!(screens.live.get(&wrong_identity), None);
    }

    #[test]
    fn active_video_streams_list_the_current_stream_then_every_video_track() {
        let mut registry = StreamRegistry::default();
        let room = Room::new();
        let blocked_wallet = "0x1111111111111111111111111111111111111111";
        room.publish(
            &mut registry,
            "cam",
            "stream:p:1",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        room.publish(
            &mut registry,
            "mic",
            "stream:p:1",
            MediaKind::Audio,
            VideoTrackSourceKind::Unknown,
        );
        room.publish(
            &mut registry,
            "share",
            blocked_wallet,
            MediaKind::Video,
            VideoTrackSourceKind::Screenshare,
        );
        let blocked = HashSet::from([blocked_wallet.as_h160().unwrap()]);
        registry.tick(Instant::now(), &blocked, &mut Screens::default());

        let row = |track_sid: &str, source_type| ActiveVideoStream {
            identity: "stream:p:1".into(),
            track_sid: track_sid.into(),
            source_type,
        };
        assert_eq!(
            registry.active_video_streams(&blocked),
            vec![
                row("livekit-video://current-stream", 1),
                row("livekit-video://stream:p:1/cam", 1),
            ]
        );
        assert_eq!(registry.active_video_streams(&HashSet::new()).len(), 3);
    }

    #[test]
    fn a_track_seen_through_two_connections_is_subscribed_once() {
        let mut registry = StreamRegistry::default();
        let mut first = Room::with_id("scene-room");
        let mut second = Room::with_id("main-room");
        let mut sinks = HashMap::new();
        for room in [&first, &second] {
            room.publish(
                &mut registry,
                "cam",
                "stream:p:1",
                MediaKind::Video,
                VideoTrackSourceKind::Camera,
            );
            room.publish(
                &mut registry,
                "mic",
                "stream:p:1",
                MediaKind::Audio,
                VideoTrackSourceKind::Unknown,
            );
        }
        let mut screens = Screens {
            demand: showing(&[StreamSource::Current], 1.0),
            ..Default::default()
        };
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        assert_eq!(first.commands(&mut sinks), vec!["+cam", "+mic"]);
        assert!(second.commands(&mut sinks).is_empty());
        assert_eq!(registry.active_video_streams(&HashSet::new()).len(), 2);
    }

    #[test]
    fn a_track_published_again_by_a_new_connection_is_subscribed_there() {
        let mut registry = StreamRegistry::default();
        let mut old = Room::new();
        let mut sinks = HashMap::new();
        old.publish(
            &mut registry,
            "cam",
            "stream:p:1",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        let mut screens = Screens {
            demand: showing(&[StreamSource::Current], 1.0),
            ..Default::default()
        };
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        assert_eq!(old.commands(&mut sinks), vec!["+cam"]);

        // The old connection is not closed yet when the new one announces the track.
        let mut new = Room::new();
        new.publish(
            &mut registry,
            "cam",
            "stream:p:1",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        assert_eq!(new.commands(&mut sinks), vec!["+cam"]);
        assert_eq!(screens.live.get(&StreamSource::Current), Some(&true));
    }

    #[test]
    fn a_closed_room_takes_its_tracks() {
        let mut registry = StreamRegistry::default();
        let mut room = Room::new();
        let mut sinks = HashMap::new();
        room.publish(
            &mut registry,
            "cam",
            "stream:p:1",
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        let mut screens = Screens {
            demand: showing(&[StreamSource::Current], 1.0),
            ..Default::default()
        };
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        room.commands(&mut sinks);
        drop(room);
        registry.tick(Instant::now(), &HashSet::new(), &mut screens);
        assert_eq!(screens.live.get(&StreamSource::Current), Some(&false));
        assert!(registry.active_video_streams(&HashSet::new()).is_empty());
    }

    #[test]
    fn blocked_publishers_are_neither_shown_nor_heard() {
        let blocked_address = "0x7d272f93f85d4094c889d386690a1ce925deaee7";
        let mut registry = StreamRegistry::default();
        let mut room = Room::new();
        let mut sinks = HashMap::new();
        room.publish(
            &mut registry,
            "cam",
            blocked_address,
            MediaKind::Video,
            VideoTrackSourceKind::Camera,
        );
        room.publish(
            &mut registry,
            "mic",
            blocked_address,
            MediaKind::Audio,
            VideoTrackSourceKind::Unknown,
        );
        let blocked: HashSet<H160> = [blocked_address.as_h160().unwrap()].into();
        let mut screens = Screens {
            demand: showing(&[StreamSource::Current], 1.0),
            ..Default::default()
        };
        registry.tick(Instant::now(), &blocked, &mut screens);
        assert!(room.commands(&mut sinks).is_empty());
        assert!(screens.live.is_empty());
    }
}
