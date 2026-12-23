//! Turns `AvatarMovement` on by feature flag and runs the global scene that moves the player with
//! it by default (the movement scene). Without that scene, or if it dies, the native controller
//! keeps the player.

use godot::prelude::*;

use super::{deep_link::truthy, feature_flags::FeatureFlags};
use crate::{
    engine::local_task::spawn_local,
    fetcher::{globals, http::get_json, scene_fetcher::NO_SCENE},
    godot_classes::dcl_global::DclGlobal,
};

/// Scenes can drive the player and read `AvatarMovementInfo`. Fail-closed: absent = the component
/// is ignored. CLI `--avatar-movement` / `--no-avatar-movement` and, outside production, the
/// deeplink `avatar-movement=true|false` win over the flag.
const FLAG_AVATAR_MOVEMENT: &str = "avatar-movement";
/// World whose scene moves the player by default, such as "movecontroller.dcl.eth". Absent = the
/// native controller. Needs `FLAG_AVATAR_MOVEMENT`. CLI `--movement-scene <world or realm URL>`
/// and, outside production, the deeplink `movement-scene=` win over the flag; "none" there keeps
/// the native controller.
const FLAG_MOVEMENT_SCENE: &str = "movement-scene";

/// How many times a scene that dies is started again in a realm: one that dies as it starts would
/// go on forever.
const MAX_RESTARTS: u32 = 3;

fn avatar_movement_enabled() -> bool {
    {
        let cli = globals::cli();
        let cli = cli.bind();
        if cli.has_arg("--no-avatar-movement".into()) {
            return false;
        }
        if cli.has_arg("--avatar-movement".into()) {
            return true;
        }
    }
    match link_param(FLAG_AVATAR_MOVEMENT) {
        Some(value) => truthy(&value),
        None => dcl_core::flags::is_enabled(FLAG_AVATAR_MOVEMENT, false),
    }
}

/// World or realm URL of the movement scene, `None` for the native controller.
fn wanted_world() -> Option<String> {
    if !avatar_movement_enabled() {
        return None;
    }
    let cli = globals::cli().bind().get_arg("--movement-scene".into());
    let world = Some(cli.to_string())
        .filter(|world| !world.is_empty())
        .or_else(|| link_param(FLAG_MOVEMENT_SCENE))
        .unwrap_or_else(|| dcl_core::flags::get_text(FLAG_MOVEMENT_SCENE, ""));
    (!world.is_empty() && world != "none").then_some(world)
}

/// Not on production: anyone can send a link, and this one picks code that drives the player.
fn link_param(name: &str) -> Option<String> {
    if DclGlobal::is_production() {
        return None;
    }
    let link = DclGlobal::try_singleton()?.bind().deep_link_obj.clone();
    let value = link.bind().get_params().get(name)?.stringify().to_string();
    (!value.is_empty()).then_some(value)
}

fn entity_id(urn: &str) -> Option<String> {
    dcl_core::realm::parse_urn(urn).map(|urn| urn.entity_id)
}

/// The scene of `world`, a name or a realm URL such as the preview server of a scene under
/// development. Not through the realm, which would move the player and save it as the last one.
async fn scene_urn(world: &str) -> Option<String> {
    let url = format!("{}about", dcl_core::realm::normalize_realm_url(world));
    let Some(about) = get_json(&url).await else {
        godot_warn!("movement scene: no valid answer from {url}");
        return None;
    };
    let urns = about
        .pointer("/configurations/scenesUrn")
        .and_then(|urns| urns.as_array());
    match urns.map(Vec::as_slice) {
        Some([urn]) => urn.as_str().map(str::to_string),
        _ => {
            godot_warn!("movement scene: {world} does not have exactly one scene");
            None
        }
    }
}

#[derive(GodotClass)]
#[class(base=Node, init)]
pub struct MovementSceneLoader {
    base: Base<Node>,

    loading: bool,
    /// The world whose scene runs, and the scene.
    world: Option<String>,
    urn: Option<String>,
    /// Entity ids of the scenes that were replaced while they still loaded.
    replaced: Vec<String>,
    restarts: u32,
}

#[godot_api]
impl INode for MovementSceneLoader {
    fn ready(&mut self) {
        let this = self.to_gd();
        let (flags, router): (Option<Gd<FeatureFlags>>, _) = {
            let global = DclGlobal::singleton();
            let global = global.bind();
            (
                global.feature_flags.clone(),
                global.deep_link_router.clone(),
            )
        };
        if let Some(flags) = flags {
            flags
                .signals()
                .flags_loaded()
                .connect_other(&this, |this: &mut Self| this.apply());
        }
        router
            .signals()
            .deep_link_received()
            .connect_other(&this, |this: &mut Self| this.apply());
        // A new session starts without global scenes, so every realm asks for it again.
        globals::realm()
            .signals()
            .realm_changed()
            .connect_other(&this, |this: &mut Self| this.apply());
        let runner = globals::scene_runner();
        runner.signals().scene_spawned().connect_other(
            &this,
            |this: &mut Self, scene_id, entity_id: GString| {
                this.on_scene_spawned(scene_id, &entity_id.to_string())
            },
        );
        runner.signals().scene_killed().connect_other(
            &this,
            |this: &mut Self, _scene_id, entity_id: GString| {
                this.on_scene_killed(&entity_id.to_string())
            },
        );
        self.apply();
    }
}

impl MovementSceneLoader {
    fn apply(&self) {
        spawn_local(apply(self.to_gd()));
    }

    fn run(&mut self, world: Option<String>, urn: Option<String>) {
        // A world that does not answer again keeps the scene it already gave.
        let urn = match urn {
            None if world == self.world => self.urn.clone(),
            urn => urn,
        };
        if urn != self.urn {
            self.unload();
        }
        self.world = world;
        self.urn = urn;
        self.restarts = 0;
        let Some(urn) = &self.urn else {
            return;
        };
        if let Some(id) = entity_id(urn) {
            self.replaced.retain(|replaced| *replaced != id);
            globals::scene_fetcher().bind_mut().run_client_scene(urn);
        }
    }

    /// A global scene that is only taken off the list goes on running, and one that is only killed
    /// stays on the list and comes back.
    fn unload(&mut self) {
        let Some(urn) = self.urn.take() else {
            return;
        };
        let Some(id) = entity_id(&urn) else {
            return;
        };
        let mut fetcher = globals::scene_fetcher();
        fetcher.bind_mut().drop_client_scene(&urn);
        let running = fetcher.bind().scene_number_of(&id);
        match running {
            Some(NO_SCENE) => self.replaced.push(id),
            Some(number) => {
                globals::scene_runner().bind_mut().kill_scene(number);
            }
            None => {}
        }
    }

    fn on_scene_spawned(&mut self, scene_id: i32, entity_id: &str) {
        if let Some(at) = self.replaced.iter().position(|id| id == entity_id) {
            self.replaced.remove(at);
            globals::scene_runner().bind_mut().kill_scene(scene_id);
        }
    }

    /// The fetcher looks for scenes to load when the realm or the parcel to load changes, not when
    /// one dies. The native controller drives the player until the scene is back.
    fn on_scene_killed(&mut self, killed: &str) {
        let Some(urn) = &self.urn else {
            return;
        };
        if self.restarts >= MAX_RESTARTS || entity_id(urn).as_deref() != Some(killed) {
            return;
        }
        let mut fetcher = globals::scene_fetcher();
        if fetcher.bind().has_client_scene(urn) {
            self.restarts += 1;
            fetcher.bind_mut().run_client_scene(urn);
        }
    }
}

async fn apply(mut this: Gd<MovementSceneLoader>) {
    loop {
        if !this.is_instance_valid() {
            return;
        }
        let enabled = avatar_movement_enabled();
        globals::scene_runner()
            .bind_mut()
            .set_avatar_movement_enabled(enabled);
        globals::comms()
            .bind_mut()
            .set_player_clips_enabled(enabled);
        let in_realm = !globals::realm().bind().get_realm_about().is_empty();
        if this.bind().loading || !in_realm {
            return;
        }
        let world = wanted_world();
        let mut urn = None;
        if let Some(world) = &world {
            this.bind_mut().loading = true;
            urn = scene_urn(world).await;
            if !this.is_instance_valid() {
                return;
            }
            this.bind_mut().loading = false;
        }
        if world == wanted_world() {
            this.bind_mut().run(world, urn);
            return;
        }
    }
}
