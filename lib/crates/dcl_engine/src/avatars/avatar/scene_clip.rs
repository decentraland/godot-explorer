//! The clips a scene plays on the avatar it moves (`AvatarMovement.animation`): its own GLBs, on a
//! layer between the locomotion machine and the upper-body emotes.
//!
//! The playback time comes with every frame, so what shows is what the scene is told. While a clip
//! loads, or when its file is broken, the locomotion machine below shows through.

use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};

use godot::classes::animation::TrackType;
use godot::classes::animation_mixer::AnimationCallbackModeProcess;
use godot::classes::{
    audio_stream_wav, Animation, AnimationLibrary, AnimationNode, AnimationNodeAnimation,
    AnimationNodeBlend2, AnimationNodeBlendTree, AnimationNodeTimeSeek, AnimationPlayer,
    AnimationTree, AudioStream, AudioStreamPlayer3D, AudioStreamWav, PackedScene,
};
use godot::prelude::*;

use super::emote_load::hotfix_legacy_prop_origin;
use super::locomotion::GAIT_IDLE_CLIP;
use crate::content::content_mapping::{
    ContentMappingAndUrl, ContentMappingAndUrlRef, DclContentMappingAndUrl,
};
use crate::content::gltf::emote::DclEmoteGltf;
use crate::engine::local_task::{await_promise, next_frame, spawn_local};
use crate::fetcher::globals;
use crate::godot_classes::dcl_avatar::DclAvatar;

/// Clips that can show at once: one playing and the ones it still fades out.
const SLOTS: usize = 4;
/// Loaded clips an avatar keeps, so that going back and forth between scenes loads nothing.
const MAX_CLIPS: usize = 96;
/// Fade (s) to an emote that plays over the clip.
const EMOTE_FADE: f32 = 0.2;
/// Fade (s) to the engine's own animation, as in dcl-one's explorer.
const RELEASE_FADE: f32 = 0.4;
/// Loudness of a movement sound, as in dcl-one's explorer: the component carries none.
const SOUND_VOLUME: f32 = 0.4;
/// Height (m) of the movement sounds, the same as the native footsteps.
const SOUND_HEIGHT: f32 = 1.315_67;

const LIBRARY: &str = "scene_clips";
const PROPS_NODE: &str = "SceneClipProps";
const PROP_CLIP: &str = "prop";
const CLIP_NODES: [&str; SLOTS] = ["SceneClip0", "SceneClip1", "SceneClip2", "SceneClip3"];
const SEEK_NODES: [&str; SLOTS] = ["SceneSeek0", "SceneSeek1", "SceneSeek2", "SceneSeek3"];
const BLEND_NODES: [&str; SLOTS] = ["SceneBlend0", "SceneBlend1", "SceneBlend2", "SceneBlend3"];

/// The file of a clip.
#[derive(Clone)]
pub struct ClipSource {
    /// Path in the scene.
    pub src: String,
    pub hash: String,
    /// The scene's files.
    pub content: ContentMappingAndUrlRef,
}

/// The clip of the scene in control, as of one frame.
#[derive(Clone)]
pub struct SceneClip {
    pub source: ClipSource,
    /// Changes when the clip starts over.
    pub play: u32,
    pub time: f32,
    pub speed: f32,
    pub looping: bool,
    /// Whether an emote may play over it.
    pub idle: bool,
    pub transition: f32,
    /// Paths in the scene of the sounds to play once.
    pub sounds: Vec<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub enum SceneClipStatus {
    /// The scene plays no clip, or none that could load.
    #[default]
    None,
    Loading,
    Ready {
        duration: f32,
    },
}

/// The share of the pose that each clip has. A new clip takes over in a straight line, and what it
/// covers keeps its proportions, so a fade that is cut short does not jump.
struct ClipMix {
    weights: [f32; SLOTS],
    /// The slot that takes over; None for the engine's own animation.
    top: Option<usize>,
    fade_left: f32,
}

impl Default for ClipMix {
    fn default() -> Self {
        Self {
            weights: [0.0; SLOTS],
            top: None,
            fade_left: 0.0,
        }
    }
}

impl ClipMix {
    fn fade_to(&mut self, top: Option<usize>, seconds: f32) {
        self.top = top;
        self.fade_left = seconds;
    }

    /// The slot that shows the least.
    fn free_slot(&self) -> usize {
        (0..SLOTS)
            .filter(|slot| Some(*slot) != self.top)
            .min_by(|a, b| self.weights[*a].total_cmp(&self.weights[*b]))
            .unwrap_or(0)
    }

    fn advance(&mut self, delta: f32) {
        let keep = if self.fade_left > delta {
            1.0 - delta / self.fade_left
        } else {
            0.0
        };
        self.fade_left = (self.fade_left - delta).max(0.0);
        let engine = 1.0 - self.weights.iter().sum::<f32>();
        for weight in &mut self.weights {
            *weight *= keep;
        }
        if let Some(top) = self.top {
            self.weights[top] = 0.0;
            let covered = self.weights.iter().sum::<f32>() + engine.max(0.0) * keep;
            self.weights[top] = 1.0 - covered;
        }
    }

    /// `blend_amount` of each slot over everything below it.
    fn amounts(&self) -> [f32; SLOTS] {
        let mut below = (1.0 - self.weights.iter().sum::<f32>()).max(0.0);
        self.weights.map(|weight| {
            below += weight;
            if weight > 0.0 {
                weight / below
            } else {
                0.0
            }
        })
    }

    fn is_clear(&self) -> bool {
        self.weights == [0.0; SLOTS]
    }
}

/// The time `time` stands for in a clip: around when it loops, held at its ends otherwise.
pub fn time_in_clip(time: f32, duration: f32, looping: bool) -> f32 {
    if duration <= 0.0 {
        0.0
    } else if looping && !(0.0..duration).contains(&time) {
        time.rem_euclid(duration)
    } else {
        time.clamp(0.0, duration)
    }
}

/// The nodes of the layer in the avatar's own copy of the tree.
struct ClipLayer {
    clips: [Gd<AnimationNodeAnimation>; SLOTS],
    library: Gd<AnimationLibrary>,
}

impl ClipLayer {
    /// Puts the layer between the locomotion machine and the upper-body emotes.
    fn install(tree: &Gd<AnimationTree>, player: &mut Gd<AnimationPlayer>) -> Option<Self> {
        let mut root = tree
            .get_tree_root()?
            .try_cast::<AnimationNodeBlendTree>()
            .ok()?;
        let clips = std::array::from_fn(|_| {
            // A node without a clip stops the whole tree, whatever its weight: an empty slot has this one.
            let mut clip = AnimationNodeAnimation::new_gd();
            clip.set_animation(GAIT_IDLE_CLIP);
            clip
        });
        root.disconnect_node("MaskedOneShot", 0);
        let mut below = "Locomotion";
        for (slot, clip) in clips.iter().enumerate() {
            let mut blend = AnimationNodeBlend2::new_gd();
            // The machine below has to go on while a clip covers it, or it comes back stale.
            blend.set_use_sync(true);
            root.add_node(CLIP_NODES[slot], clip);
            root.add_node(SEEK_NODES[slot], &AnimationNodeTimeSeek::new_gd());
            root.add_node(BLEND_NODES[slot], &blend.upcast::<AnimationNode>());
            root.connect_node(SEEK_NODES[slot], 0, CLIP_NODES[slot]);
            root.connect_node(BLEND_NODES[slot], 0, below);
            root.connect_node(BLEND_NODES[slot], 1, SEEK_NODES[slot]);
            below = BLEND_NODES[slot];
        }
        root.connect_node("MaskedOneShot", 0, below);

        let library = AnimationLibrary::new_gd();
        player.add_animation_library(LIBRARY, &library);
        Some(Self { clips, library })
    }

    fn pose(tree: &mut Gd<AnimationTree>, amounts: &[f32; SLOTS], times: &[f32; SLOTS]) {
        for slot in 0..SLOTS {
            tree.set(
                &format!("parameters/{}/blend_amount", BLEND_NODES[slot]),
                &amounts[slot].to_variant(),
            );
            if amounts[slot] > 0.0 {
                tree.set(
                    &format!("parameters/{}/seek_request", SEEK_NODES[slot]),
                    &times[slot].to_variant(),
                );
            }
        }
    }
}

/// What a clip brings along, a glider for one. It has a player of its own: in the avatar's tree a
/// fade would blend it with its rest pose.
struct ClipProp {
    node: Gd<Node3D>,
    player: Gd<AnimationPlayer>,
}

impl ClipProp {
    fn free(self) {
        for mut node in [self.player.upcast::<Node>(), self.node.upcast()] {
            if node.is_instance_valid() {
                node.queue_free();
            }
        }
    }
}

struct LoadedClip {
    /// Name in the layer's library.
    name: String,
    duration: f32,
    prop: Option<ClipProp>,
}

enum ClipFile {
    Loading,
    Failed,
    Ready(LoadedClip),
}

struct KnownClip {
    file: ClipFile,
    last_used: u64,
}

/// A clip in a slot. Only the top one follows the scene; the others play on as they fade.
#[derive(Default)]
struct PlayedClip {
    hash: String,
    time: f32,
    speed: f32,
    looping: bool,
    duration: f32,
}

#[derive(Default)]
pub struct SceneClips {
    layer: Option<ClipLayer>,
    /// By content hash.
    known: HashMap<String, KnownClip>,
    uses: u64,
    /// Clips to load before the scene plays them, one at a time.
    upcoming: VecDeque<ClipSource>,
    preparing: bool,
    wanted: Option<SceneClip>,
    mix: ClipMix,
    slots: [PlayedClip; SLOTS],
    /// The `SceneClip::play` that the top slot shows.
    shown: Option<u32>,
    /// The sounds the scene asked for last: the same list again is the same request.
    sounds: Vec<String>,
}

impl SceneClips {
    pub fn status(&self) -> SceneClipStatus {
        let Some(wanted) = &self.wanted else {
            return SceneClipStatus::None;
        };
        match self.known.get(&wanted.source.hash).map(|known| &known.file) {
            Some(ClipFile::Ready(clip)) => SceneClipStatus::Ready {
                duration: clip.duration,
            },
            Some(ClipFile::Loading) => SceneClipStatus::Loading,
            Some(ClipFile::Failed) | None => SceneClipStatus::None,
        }
    }

    /// The scene brings the avatar's movement sounds as well as its pose.
    pub fn replaces_native(&self) -> bool {
        self.status() != SceneClipStatus::None
    }

    /// The scene's clip shows, so the engine's glider does not.
    pub fn hides_native_props(&self) -> bool {
        self.shown.is_some()
    }

    /// The scene says that the avatar only stands, so an emote may play over the clip whatever the
    /// body does.
    pub fn stands(&self) -> bool {
        self.replaces_native() && self.wanted.as_ref().is_some_and(|clip| clip.idle)
    }

    /// The feet and the head follow the ground and the camera only in a pose that stands.
    pub fn frees_rig(&self) -> bool {
        !self.replaces_native() || self.stands()
    }

    /// The least recently used clip that no slot shows, once there are too many.
    fn clip_to_drop(&self) -> Option<String> {
        if self.known.len() <= MAX_CLIPS {
            return None;
        }
        self.known
            .iter()
            .filter(|(hash, known)| {
                !matches!(known.file, ClipFile::Loading)
                    && !self.slots.iter().any(|slot| slot.hash == **hash)
            })
            .min_by_key(|(_, known)| known.last_used)
            .map(|(hash, _)| hash.clone())
    }

    /// Marks a file as in use. True when it still has to load.
    fn use_file(&mut self, hash: &str) -> bool {
        self.uses += 1;
        let last_used = self.uses;
        if let Some(known) = self.known.get_mut(hash) {
            known.last_used = last_used;
            return false;
        }
        self.known.insert(
            hash.to_string(),
            KnownClip {
                file: ClipFile::Loading,
                last_used,
            },
        );
        true
    }

    /// The next clip to prepare, while there is room for more.
    fn next_upcoming(&mut self) -> Option<ClipSource> {
        while let Some(clip) = self.upcoming.pop_front() {
            if self.known.len() < MAX_CLIPS && self.use_file(&clip.hash) {
                return Some(clip);
            }
        }
        None
    }

    fn drop_clip(&mut self, hash: &str) {
        let Some(KnownClip {
            file: ClipFile::Ready(clip),
            ..
        }) = self.known.remove(hash)
        else {
            return;
        };
        if let Some(layer) = &mut self.layer {
            layer.library.remove_animation(clip.name.as_str());
        }
        if let Some(prop) = clip.prop {
            prop.free();
        }
    }

    /// Gives the wanted clip a slot, or fades to what is below when there is none to show.
    fn choose(&mut self, emoting: bool) {
        let wanted = self.wanted.as_ref().filter(|_| !emoting);
        let ready = wanted.and_then(|wanted| match &self.known.get(&wanted.source.hash)?.file {
            ClipFile::Ready(clip) => Some((wanted, clip)),
            _ => None,
        });
        let Some((wanted, clip)) = ready else {
            if self.shown.take().is_some() {
                let fade = if emoting { EMOTE_FADE } else { RELEASE_FADE };
                self.mix.fade_to(None, fade);
            }
            return;
        };
        if self.shown != Some(wanted.play) {
            let slot = self.mix.free_slot();
            if let Some(layer) = &mut self.layer {
                layer.clips[slot].set_animation(&format!("{LIBRARY}/{}", clip.name));
            }
            self.mix.fade_to(Some(slot), wanted.transition);
            self.slots[slot].hash = wanted.source.hash.clone();
            self.slots[slot].duration = clip.duration;
            self.shown = Some(wanted.play);
        }
        if let Some(top) = self.mix.top {
            let slot = &mut self.slots[top];
            slot.time = wanted.time;
            slot.speed = wanted.speed;
            slot.looping = wanted.looping;
        }
    }

    fn play(&mut self, delta: f32) -> ([f32; SLOTS], [f32; SLOTS]) {
        for (index, slot) in self.slots.iter_mut().enumerate() {
            if Some(index) != self.mix.top {
                slot.time += slot.speed * delta;
            }
            slot.time = time_in_clip(slot.time, slot.duration, slot.looping);
        }
        self.mix.advance(delta);
        for (index, slot) in self.slots.iter_mut().enumerate() {
            if self.mix.weights[index] <= 0.0 && Some(index) != self.mix.top {
                slot.hash.clear();
            }
        }
        (
            self.mix.amounts(),
            std::array::from_fn(|slot| self.slots[slot].time),
        )
    }

    /// Shows the prop of the top clip, in the clip's pose, and no other.
    fn pose_props(&mut self) {
        let top = self.mix.top.map(|top| &self.slots[top]);
        for (hash, known) in &mut self.known {
            let ClipFile::Ready(LoadedClip {
                prop: Some(prop), ..
            }) = &mut known.file
            else {
                continue;
            };
            let shown = top.filter(|slot| slot.hash == *hash);
            if prop.node.is_visible() != shown.is_some() {
                prop.node.set_visible(shown.is_some());
            }
            if let Some(slot) = shown {
                prop.player.seek_ex(slot.time as f64).update(true).done();
            }
        }
    }
}

impl DclAvatar {
    /// What the scene in control plays this frame; None when it leaves the avatar to the engine.
    pub fn set_scene_clip(&mut self, clip: Option<SceneClip>) -> SceneClipStatus {
        self.play_scene_sounds(clip.as_ref());
        if let Some(clip) = &clip {
            if self.scene_clips.use_file(&clip.source.hash) {
                spawn_local(load_scene_clip(self.to_gd(), clip.source.clone()));
            }
        }
        self.scene_clips.wanted = clip;
        self.scene_clips.status()
    }

    /// Loads clips that the scene is about to play: one that loads when it is first played shows
    /// the engine's own animation until then.
    pub fn prepare_scene_clips(&mut self, sources: Vec<ClipSource>) {
        self.scene_clips.upcoming.extend(sources);
        if !self.scene_clips.preparing && !self.scene_clips.upcoming.is_empty() {
            self.scene_clips.preparing = true;
            spawn_local(prepare_scene_clips(self.to_gd()));
        }
    }

    /// Poses the layer for the tree's next update.
    pub(crate) fn scene_clip_process(&mut self, delta: f64) {
        let emoting = self.emote.playing_single || self.emote.playing_mixed;
        let clips = &mut self.scene_clips;
        clips.choose(emoting);
        if clips.shown.is_none() && clips.mix.is_clear() {
            return;
        }
        let (amounts, times) = clips.play(delta as f32);
        clips.pose_props();
        if let Some(nodes) = self.nodes.as_mut() {
            ClipLayer::pose(&mut nodes.animation_tree, &amounts, &times);
        }
    }

    fn add_scene_clip(&mut self, clip: &ClipSource, gltf: &Gd<DclEmoteGltf>) -> Option<LoadedClip> {
        let gltf = gltf.bind();
        let source = gltf.get_default_animation()?;
        let avatar_clip = tracks_of(&source, |path| !path.starts_with("Armature_Prop"));
        let mut loaded = self.add_avatar_clip(&clip.hash, &avatar_clip)?;
        match gltf.get_armature_prop() {
            Some(node) => {
                let motion = gltf.get_prop_animation().unwrap_or(source);
                loaded.prop = self.add_clip_prop(
                    node,
                    &tracks_of(&motion, |path| path.starts_with("Armature_Prop")),
                );
            }
            None => share_clip(&clip.hash, &avatar_clip),
        }
        Some(loaded)
    }

    fn add_avatar_clip(&mut self, hash: &str, avatar_clip: &Gd<Animation>) -> Option<LoadedClip> {
        let nodes = self.nodes.as_mut()?;
        if self.scene_clips.layer.is_none() {
            self.scene_clips.layer =
                ClipLayer::install(&nodes.animation_tree, &mut nodes.animation_player);
        }
        let name = hash.replace(['/', ':', ',', '['], "_");
        self.scene_clips
            .layer
            .as_mut()?
            .library
            .add_animation(name.as_str(), avatar_clip);
        Some(LoadedClip {
            name,
            duration: avatar_clip.get_length(),
            prop: None,
        })
    }

    fn add_clip_prop(&mut self, mut node: Gd<Node3D>, motion: &Gd<Animation>) -> Option<ClipProp> {
        let mut parent = match self.base().get_node_or_null(PROPS_NODE) {
            Some(parent) => parent,
            None => {
                let mut parent = Node3D::new_alloc();
                parent.set_name(PROPS_NODE);
                self.base_mut().add_child(&parent);
                parent.upcast()
            }
        };
        if let Some(mut old_parent) = node.get_parent() {
            old_parent.remove_child(&node);
        }
        node.set_owner(Gd::null_arg());
        hotfix_legacy_prop_origin(&mut node);
        if let Some(mut own_player) = node.try_get_node_as::<AnimationPlayer>("AnimationPlayer") {
            own_player.stop();
            own_player.queue_free();
        }
        parent.add_child(&node);
        crate::avatars::mesh_assembler::apply_toon_material_recursive(
            &node.clone().upcast::<Node>(),
        );
        node.hide();

        let mut library = AnimationLibrary::new_gd();
        library.add_animation(PROP_CLIP, motion);
        let mut player = AnimationPlayer::new_alloc();
        parent.add_child(&player);
        player.set_root_node("..");
        player.set_callback_mode_process(AnimationCallbackModeProcess::MANUAL);
        player.add_animation_library("", &library);
        player.play_ex().name(PROP_CLIP).custom_speed(0.0).done();
        Some(ClipProp { node, player })
    }

    fn play_scene_sounds(&mut self, clip: Option<&SceneClip>) {
        let Some(clip) = clip else {
            self.scene_clips.sounds.clear();
            return;
        };
        if self.scene_clips.sounds == clip.sounds {
            return;
        }
        self.scene_clips.sounds = clip.sounds.clone();
        for sound in &clip.sounds {
            let promise = globals::content_provider().bind_mut().fetch_audio(
                sound.as_str().into(),
                DclContentMappingAndUrl::from_ref(clip.source.content.clone()),
            );
            let avatar = self.to_gd();
            spawn_local(async move {
                let stream = await_promise(promise).await.try_to::<Gd<AudioStream>>();
                if let (Ok(stream), true) = (stream, avatar.is_instance_valid()) {
                    play_once(avatar.upcast(), stream);
                }
            });
        }
    }
}

/// Plays a movement sound where the avatar's own steps sound, over the ones still playing.
fn play_once(mut avatar: Gd<Node>, stream: Gd<AudioStream>) {
    let mut player = AudioStreamPlayer3D::new_alloc();
    player.set_position(Vector3::new(0.0, SOUND_HEIGHT, 0.0));
    player.set_unit_size(1.0);
    player.set_max_db(0.0);
    player.set_max_distance(50.0);
    player.set_attenuation_filter_cutoff_hz(20_500.0);
    player.set_volume_linear(SOUND_VOLUME);
    player.set_bus("AvatarAndEmotes");
    player.set_stream(&without_loop(stream));
    avatar.add_child(&player);
    let mut done = player.clone();
    player
        .signals()
        .finished()
        .connect(move || done.queue_free());
    player.play();
}

/// A WAV can carry loop points, and a movement sound plays once.
fn without_loop(stream: Gd<AudioStream>) -> Gd<AudioStream> {
    match stream.try_cast::<AudioStreamWav>() {
        Ok(wav) if wav.get_loop_mode() != audio_stream_wav::LoopMode::DISABLED => {
            let mut once = wav.duplicate_resource();
            once.set_loop_mode(audio_stream_wav::LoopMode::DISABLED);
            once.upcast()
        }
        Ok(wav) => wav.upcast(),
        Err(other) => other,
    }
}

/// A copy of `clip` with the bone and node tracks that `keep` takes. The emote pipeline also adds
/// tracks that show the prop and call the emote's sound.
fn tracks_of(clip: &Gd<Animation>, keep: impl Fn(&str) -> bool) -> Gd<Animation> {
    let mut copy: Gd<Animation> = clip.duplicate_resource();
    for track in (0..copy.get_track_count()).rev() {
        let moves = matches!(
            copy.track_get_type(track),
            TrackType::POSITION_3D
                | TrackType::ROTATION_3D
                | TrackType::SCALE_3D
                | TrackType::BLEND_SHAPE
        );
        if !moves || !keep(&copy.track_get_path(track).to_string()) {
            copy.remove_track(track);
        }
    }
    copy
}

/// The scene's files without its sounds: the emote loader would take any of them for the emote's.
fn silent_mapping(content: &ContentMappingAndUrl) -> Gd<DclContentMappingAndUrl> {
    let files: VarDictionary = content
        .files()
        .iter()
        .filter(|(file, _)| !file.ends_with(".mp3") && !file.ends_with(".ogg"))
        .map(|(file, hash)| (file.to_variant(), hash.to_variant()))
        .collect();
    DclContentMappingAndUrl::from_values(content.base_url.as_str().into(), files)
}

async fn prepare_scene_clips(avatar: Gd<DclAvatar>) {
    let mut avatar = avatar;
    while avatar.is_instance_valid() {
        let next = {
            let mut this = avatar.bind_mut();
            let next = this.scene_clips.next_upcoming();
            this.scene_clips.preparing = next.is_some();
            next
        };
        let Some(clip) = next else {
            return;
        };
        load_scene_clip(avatar.clone(), clip).await;
        next_frame().await;
    }
}

/// Whether a loaded GLB moves the avatar: it has the avatar's bones, as nodes or in a skeleton.
pub fn is_avatar_clip(scene: &Gd<PackedScene>) -> bool {
    const BONE: &str = "Avatar_Hips";
    let Some(state) = scene.get_state() else {
        return false;
    };
    (0..state.get_node_count()).any(|node| {
        state.get_node_name(node) == BONE
            || (state.get_node_type(node) == "Skeleton3D"
                && (0..state.get_node_property_count(node)).any(|property| {
                    state
                        .get_node_property_value(node, property)
                        .try_to::<GString>()
                        .is_ok_and(|value| value == BONE)
                }))
    })
}

thread_local! {
    /// The clips without a prop that some avatar has, by content hash: the players around often
    /// play the same ones.
    static SHARED: RefCell<HashMap<String, InstanceId>> = RefCell::default();
}

fn share_clip(hash: &str, clip: &Gd<Animation>) {
    SHARED.with_borrow_mut(|shared| {
        shared.retain(|_, id| id.lookup_validity());
        shared.insert(hash.to_string(), clip.instance_id());
    });
}

fn shared_clip(hash: &str) -> Option<Gd<Animation>> {
    let id = SHARED.with_borrow(|shared| shared.get(hash).copied())?;
    Gd::try_from_instance_id(id).ok()
}

/// The clip's animation out of its file, added to the avatar.
async fn fetch_scene_clip(avatar: &Gd<DclAvatar>, clip: &ClipSource) -> Option<LoadedClip> {
    let mapping = silent_mapping(&clip.content);
    let cli = globals::cli();
    let runtime_only = {
        let cli = cli.bind();
        cli.only_no_optimized_scene_emotes || cli.only_no_optimized
    };
    let loader = avatar.bind().emote.loader.clone();
    let path = loader
        .load_from_mapping(&clip.hash, &clip.src, &mapping, runtime_only)
        .await;
    if path.is_empty() || !avatar.is_instance_valid() {
        return None;
    }
    let gltf = loader
        .get_emote_gltf(&clip.hash, &clip.src, Some(&mapping), avatar)
        .await?;
    if !avatar.is_instance_valid() {
        return None;
    }
    avatar.clone().bind_mut().add_scene_clip(clip, &gltf)
}

async fn load_scene_clip(avatar: Gd<DclAvatar>, clip: ClipSource) {
    if !avatar.is_instance_valid() {
        return;
    }
    let mut avatar = avatar;
    let loaded = match shared_clip(&clip.hash) {
        Some(shared) => avatar.bind_mut().add_avatar_clip(&clip.hash, &shared),
        None => fetch_scene_clip(&avatar, &clip).await,
    };
    if !avatar.is_instance_valid() {
        return;
    }
    if loaded.is_some() {
        // The tree takes the player's new library at the end of the frame.
        next_frame().await;
        next_frame().await;
        if !avatar.is_instance_valid() {
            return;
        }
    } else {
        tracing::warn!("AvatarMovement: {} has no clip for the avatar", clip.src);
    }
    let mut this = avatar.bind_mut();
    let clips = &mut this.scene_clips;
    if let Some(known) = clips.known.get_mut(&clip.hash) {
        known.file = loaded.map_or(ClipFile::Failed, ClipFile::Ready);
    }
    if let Some(unused) = clips.clip_to_drop() {
        clips.drop_clip(&unused);
    }
}

// itests live in a non-cfg(test) module so they compile into the extension and register with the
// Godot test runner.
mod itest {
    use godot::classes::Skeleton3D;

    use super::*;

    const TICK: f64 = 1.0 / 60.0;
    const HEAD: &str = "Armature/Skeleton3D:Avatar_Head";

    struct Rig {
        root: Gd<Node3D>,
        tree: Gd<AnimationTree>,
        skeleton: Gd<Skeleton3D>,
        layer: ClipLayer,
    }

    impl Rig {
        fn new(ctx: &crate::framework::TestContext) -> Self {
            let scene = load::<PackedScene>("res://src/decentraland_components/avatar/avatar.tscn");
            let mut avatar = scene.instantiate().expect("avatar.tscn instantiates");
            let mut root = Node3D::new_alloc();
            for path in ["AnimationPlayer", "AnimationTree", "Armature"] {
                let node = avatar.get_node_as::<Node>(path);
                avatar.remove_child(&node);
                root.add_child(&node);
            }
            avatar.free();
            ctx.scene_tree.clone().add_child(&root);
            let mut tree = root.get_node_as::<AnimationTree>("AnimationTree");
            // The nodes of the packed scene are shared, and the layer adds to them.
            let nodes = tree.get_tree_root().expect("the avatar has a tree");
            tree.set_tree_root(&nodes.duplicate_resource_ex().deep_internal().done());
            tree.set_callback_mode_process(AnimationCallbackModeProcess::MANUAL);
            tree.set_active(true);
            let mut player = root.get_node_as::<AnimationPlayer>("AnimationPlayer");
            let layer = ClipLayer::install(&tree, &mut player).expect("the layer fits the tree");
            Self {
                skeleton: root.get_node_as::<Skeleton3D>("Armature/Skeleton3D"),
                root,
                tree,
                layer,
            }
        }

        /// Puts in `slot` a clip of one second that turns the head from 0 to `angle` radians.
        fn add_turn(&mut self, slot: usize, angle: f32) {
            let mut clip = Animation::new_gd();
            clip.set_length(1.0);
            let track = clip.add_track(TrackType::ROTATION_3D);
            clip.track_set_path(track, HEAD);
            clip.rotation_track_insert_key(track, 0.0, Quaternion::default());
            clip.rotation_track_insert_key(
                track,
                1.0,
                Quaternion::from_axis_angle(Vector3::UP, angle),
            );
            let name = format!("turn{slot}");
            self.layer.library.add_animation(name.as_str(), &clip);
            self.layer.clips[slot].set_animation(&format!("{LIBRARY}/{name}"));
            // The tree copies the player's libraries at the end of a frame.
            if !self.tree.has_animation_library(LIBRARY) {
                self.tree
                    .add_animation_library(LIBRARY, &self.layer.library);
            }
        }

        fn head(&mut self, amounts: [f32; SLOTS], times: [f32; SLOTS]) -> Quaternion {
            ClipLayer::pose(&mut self.tree, &amounts, &times);
            self.tree.advance(TICK);
            self.skeleton.get_bone_pose_rotation(self.head_bone())
        }

        fn head_bone(&self) -> i32 {
            let head = self.skeleton.find_bone("Avatar_Head");
            assert!(head >= 0, "the avatar has a head");
            head
        }
    }

    fn turn(rotation: Quaternion) -> f32 {
        2.0 * rotation.y.atan2(rotation.w)
    }

    #[godot::test::itest]
    fn itest_a_scene_clip_shows_the_time_it_is_given(ctx: &crate::framework::TestContext) {
        let mut rig = Rig::new(ctx);
        let rest = rig.skeleton.get_bone_pose_rotation(rig.head_bone());
        let engine = rig.head([0.0; SLOTS], [0.0; SLOTS]);
        assert!(
            rest.angle_to(engine) > 0.01,
            "the engine animates the avatar while the layer is empty"
        );
        rig.add_turn(0, 1.0);
        for time in [0.25, 0.75, 0.5, 1.0, 0.0] {
            let shown = turn(rig.head([1.0, 0.0, 0.0, 0.0], [time; SLOTS]));
            assert!((shown - time).abs() < 0.02, "{shown} at {time} s");
        }
        let after = rig.head([0.0; SLOTS], [0.0; SLOTS]);
        assert!(
            engine.angle_to(after) < 0.05,
            "the engine's own animation is back: {engine} and then {after}"
        );
        rig.root.free();
    }

    fn packed(node: Gd<Node3D>) -> Gd<PackedScene> {
        let mut scene = PackedScene::new_gd();
        scene.pack(&node);
        node.free();
        scene
    }

    #[godot::test::itest]
    fn itest_an_avatar_clip_has_the_bones_of_the_avatar(_ctx: &crate::framework::TestContext) {
        let mut root = Node3D::new_alloc();
        let mut hips = Node3D::new_alloc();
        hips.set_name("Avatar_Hips");
        root.add_child(&hips);
        hips.set_owner(&root);
        assert!(is_avatar_clip(&packed(root)));

        for (bone, moves_the_avatar) in [("Avatar_Hips", true), ("Bone", false)] {
            let mut skeleton = Skeleton3D::new_alloc();
            skeleton.add_bone(bone);
            assert_eq!(is_avatar_clip(&packed(skeleton.upcast())), moves_the_avatar);
        }
    }

    #[godot::test::itest]
    fn itest_scene_clips_blend_by_their_weights(ctx: &crate::framework::TestContext) {
        let mut rig = Rig::new(ctx);
        rig.add_turn(0, 1.0);
        rig.add_turn(2, 0.2);
        rig.head([0.0; SLOTS], [0.0; SLOTS]);
        let shown = turn(rig.head([1.0, 0.0, 0.5, 0.0], [1.0; SLOTS]));
        assert!((shown - 0.6).abs() < 0.03, "{shown}");
        rig.root.free();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::content::content_mapping::ContentMappingAndUrl;

    const FRAME: f32 = 0.1;

    fn close(a: f32, b: f32) -> bool {
        (a - b).abs() < 1e-4
    }

    #[test]
    fn a_clip_takes_over_in_a_straight_line() {
        let mut mix = ClipMix::default();
        mix.fade_to(Some(0), 0.4);
        for expected in [0.25, 0.5, 0.75, 1.0, 1.0] {
            mix.advance(FRAME);
            assert!(close(mix.weights[0], expected), "{:?}", mix.weights);
        }
        mix.fade_to(None, 0.2);
        mix.advance(FRAME);
        assert!(close(mix.weights[0], 0.5));
        mix.advance(FRAME);
        assert!(mix.is_clear());
    }

    #[test]
    fn a_fade_of_no_time_cuts() {
        let mut mix = ClipMix::default();
        mix.fade_to(Some(1), 0.0);
        mix.advance(0.0);
        assert_eq!(mix.weights, [0.0, 1.0, 0.0, 0.0]);
    }

    #[test]
    fn an_interrupted_fade_does_not_jump() {
        let mut mix = ClipMix::default();
        mix.fade_to(Some(0), 0.0);
        mix.advance(FRAME);
        mix.fade_to(Some(1), 0.4);
        mix.advance(FRAME);
        mix.advance(FRAME);
        let before = mix.weights;
        let slot = mix.free_slot();
        assert_eq!(slot, 2);
        mix.fade_to(Some(slot), 0.4);
        mix.advance(0.0);
        assert_eq!(mix.weights, before);
        mix.advance(FRAME);
        assert!(close(mix.weights[0], 0.375) && close(mix.weights[1], 0.375));
        assert!(close(mix.weights.iter().sum(), 1.0));
    }

    #[test]
    fn the_amounts_give_each_slot_its_weight() {
        let mix = ClipMix {
            weights: [0.2, 0.0, 0.5, 0.1],
            ..Default::default()
        };
        let mut shares = vec![1.0];
        for amount in mix.amounts() {
            for share in &mut shares {
                *share *= 1.0 - amount;
            }
            shares.push(amount);
        }
        let expected = [0.2, 0.2, 0.0, 0.5, 0.1];
        assert!(
            shares.iter().zip(expected).all(|(a, b)| close(*a, b)),
            "{shares:?}"
        );
    }

    #[test]
    fn a_clip_is_prepared_once_and_only_while_there_is_room() {
        let source = |hash: &str| ClipSource {
            src: format!("{hash}.glb"),
            hash: hash.to_string(),
            content: ContentMappingAndUrlRef::new(ContentMappingAndUrl::default()),
        };
        let mut clips = SceneClips::default();
        assert!(clips.use_file("walk"));
        clips.upcoming.extend(["walk", "run", "run"].map(source));
        assert_eq!(
            clips.next_upcoming().map(|clip| clip.hash).as_deref(),
            Some("run")
        );
        assert!(clips.next_upcoming().is_none());

        for index in clips.known.len()..MAX_CLIPS {
            clips.use_file(&index.to_string());
        }
        clips.upcoming.push_back(source("jump"));
        assert!(clips.next_upcoming().is_none());
    }

    #[test]
    fn time_wraps_or_stays_at_the_ends() {
        assert!(close(time_in_clip(2.5, 1.0, true), 0.5));
        assert!(close(time_in_clip(-0.25, 1.0, true), 0.75));
        assert_eq!(time_in_clip(1.0, 1.0, true), 0.0);
        assert_eq!(time_in_clip(2.5, 1.0, false), 1.0);
        assert_eq!(time_in_clip(-1.0, 1.0, false), 0.0);
        assert_eq!(time_in_clip(3.0, 0.0, true), 0.0);
    }
}
