use std::sync::atomic::{AtomicU32, Ordering};

use godot::prelude::*;

use crate::avatars::avatar::scene_clip::{ClipSource, SceneClip, SceneClipStatus};

static TELEPORTS: AtomicU32 = AtomicU32::new(0);

/// The player movement a scene controls, as of the current frame. One object is reused for the
/// whole session: `SceneManager` fills it and hands it to `player_moved_by_scene`.
#[derive(GodotClass)]
#[class(init, base=RefCounted)]
pub struct DclPlayerMovement {
    /// False in the one signal that gives the control back to the native controller.
    pub driven: bool,
    pub controller_scene_id: i32,
    pub delta: f32,
    /// Velocity after collisions, without the carry of a moving floor.
    pub velocity: Vector3,
    pub grounded: bool,
    /// None when the scene leaves the choice to the engine, or names a file it does not have.
    pub clip: Option<SceneClip>,

    /// Entity id of the scene in control, for the others to find the clip's file.
    pub scene_hash: String,
    /// The second of the clip that the scene moved it to in this frame.
    pub jumped: Option<f32>,
    /// Pitch and roll of the avatar, degrees.
    pub tilt: Vector2,

    /// Clips the scene will want soon. The receiver takes them.
    pub upcoming_clips: Vec<ClipSource>,
    /// Set by the receiver: what became of `clip`.
    pub clip_status: SceneClipStatus,
    /// Set by the receiver: an emote covers the clip, so its playback time stands still.
    pub animation_held: bool,
    /// Set by the receiver: false while a panel has the focus, which releases the keys that move
    /// the player.
    #[init(val = true)]
    pub world_focused: bool,
}

impl DclPlayerMovement {
    /// The engine placed the player somewhere else: a velocity that a scene computed for the
    /// place before is not applied. Static because `move_to` can run from inside `SceneManager`.
    pub fn notify_teleport() {
        TELEPORTS.fetch_add(1, Ordering::Relaxed);
    }

    pub fn teleports() -> u32 {
        TELEPORTS.load(Ordering::Relaxed)
    }
}
