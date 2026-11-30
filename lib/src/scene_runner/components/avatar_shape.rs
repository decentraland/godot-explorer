use crate::{
    avatars::{
        avatar_scene::AvatarScene,
        avatar_type::DclAvatarWireFormat,
        scene_look::SceneLook,
        scene_wearables::{resolve_scene_wearables, ResolvedWearable},
    },
    comms::profile::{AvatarColor, AvatarColor3, AvatarEmote, AvatarWireFormat},
    content::content_mapping::ContentMappingAndUrlRef,
    dcl::{
        components::{
            proto_components::{
                common::Color3,
                sdk::components::{EmoteState, PbAvatarEmoteCommand, PbAvatarShape},
            },
            SceneComponentId, SceneEntityId,
        },
        crdt::{
            grow_only_set::GenericGrowOnlySetComponentOperation,
            last_write_wins::LastWriteWinsComponentOperation, SceneCrdtState,
            SceneCrdtStateProtoComponents,
        },
    },
    godot_classes::dcl_global::DclGlobal,
    scene_runner::{godot_dcl_scene::add_own_visual_child, scene::Scene},
};
use godot::{classes::Node, prelude::*};

#[allow(dead_code)]
trait ToDictionaryColorObject {
    fn to_dictionary_color_object(&self) -> VarDictionary;
}

impl ToDictionaryColorObject for crate::dcl::components::proto_components::common::Color3 {
    fn to_dictionary_color_object(&self) -> VarDictionary {
        let mut dictionary = VarDictionary::new();
        dictionary.set("r", self.r);
        dictionary.set("g", self.g);
        dictionary.set("b", self.b);
        dictionary.set("a", 1.0);
        let mut ret_dictionary = VarDictionary::new();
        ret_dictionary.set("color", dictionary);
        ret_dictionary
    }
}
impl ToDictionaryColorObject for crate::dcl::components::proto_components::common::Color4 {
    fn to_dictionary_color_object(&self) -> VarDictionary {
        let mut dictionary = VarDictionary::new();
        dictionary.set("r", self.r);
        dictionary.set("g", self.g);
        dictionary.set("b", self.b);
        dictionary.set("a", self.a);
        let mut ret_dictionary = VarDictionary::new();
        ret_dictionary.set("color", dictionary);
        ret_dictionary
    }
}

fn color3_to_avatar_color(color: Color3) -> AvatarColor {
    AvatarColor {
        color: AvatarColor3 {
            r: color.r,
            g: color.g,
            b: color.b,
        },
    }
}

/// Wearables past this count are dropped from a player's scene look.
const MAX_PLAYER_SCENE_WEARABLES: usize = 32;

/// `engine.PlayerEntity` or another player's entity: there `AvatarShape` changes that player's
/// look instead of drawing an NPC.
fn is_player_entity(entity: &SceneEntityId) -> bool {
    *entity == SceneEntityId::PLAYER
        || (AvatarScene::FROM_ENTITY_ID..AvatarScene::MAX_ENTITY_ID).contains(&entity.number)
}

fn resolve_wearables(
    scene_entity_id: &str,
    content_mapping: &ContentMappingAndUrlRef,
    wearables: &[String],
) -> Vec<ResolvedWearable> {
    let mut content_provider = DclGlobal::singleton().bind().content_provider.clone();
    let mut content_provider = content_provider.bind_mut();
    resolve_scene_wearables(
        &mut content_provider.scene_wearables,
        scene_entity_id,
        content_mapping,
        wearables,
    )
}

fn scene_categories(wearables: &[ResolvedWearable]) -> Vec<String> {
    wearables
        .iter()
        .filter_map(|wearable| wearable.scene_category.map(String::from))
        .collect()
}

/// `id`, `name`, the expression trigger, `emotes` and `talking` are ignored on player entities.
fn player_scene_look(shape: &PbAvatarShape, mut wearables: Vec<ResolvedWearable>) -> SceneLook {
    if wearables.len() > MAX_PLAYER_SCENE_WEARABLES {
        tracing::debug!(
            "AvatarShape on a player lists {} wearables, only the first {MAX_PLAYER_SCENE_WEARABLES} are used",
            wearables.len()
        );
        wearables.truncate(MAX_PLAYER_SCENE_WEARABLES);
    }
    SceneLook {
        body_shape: shape.body_shape.clone(),
        skin: shape.skin_color.clone().map(color3_to_avatar_color),
        hair: shape.hair_color.clone().map(color3_to_avatar_color),
        eyes: shape.eye_color.clone().map(color3_to_avatar_color),
        show_only_wearables: shape.show_only_wearables,
        scene_categories: scene_categories(&wearables),
        wearables: wearables.into_iter().map(|wearable| wearable.urn).collect(),
    }
}

/// Pull the emote still mid-playback off an avatar node about to be freed and turn
/// it into an `ES_INTERRUPTED` entry. Returns None when nothing was playing.
fn take_unfinished_emote(avatar_node: &mut Gd<Node>) -> Option<PbAvatarEmoteCommand> {
    let info = avatar_node
        .call("take_unfinished_emote", &[])
        .try_to::<VarArray>()
        .ok()?;
    if info.len() != 2 {
        return None;
    }
    let urn = info.at(0).try_to::<GString>().ok()?.to_string();
    let mask = info.at(1).try_to::<i64>().unwrap_or(-1);
    Some(PbAvatarEmoteCommand {
        emote_urn: urn,
        r#loop: false,
        timestamp: 0,
        mask: crate::avatars::emote_mask::component_mask_from_internal(mask),
        state: Some(EmoteState::EsInterrupted as i32),
    })
}

pub fn update_avatar_shape(scene: &mut Scene, crdt_state: &mut SceneCrdtState) {
    let godot_dcl_scene = &mut scene.godot_dcl_scene;
    let dirty_lww_components = &scene.current_dirty.lww_components;
    let avatar_shape_component = SceneCrdtStateProtoComponents::get_avatar_shape(crdt_state);

    if let Some(avatar_shape_dirty) = dirty_lww_components.get(&SceneComponentId::AVATAR_SHAPE) {
        for entity in avatar_shape_dirty {
            let new_value = avatar_shape_component.get(entity);
            if new_value.is_none() {
                continue;
            }

            let new_value = new_value.unwrap();
            if is_player_entity(entity) {
                let look = new_value.value.as_ref().map(|shape| {
                    let wearables = resolve_wearables(
                        &scene.scene_entity_definition.id,
                        &scene.content_mapping,
                        &shape.wearables,
                    );
                    player_scene_look(shape, wearables)
                });
                let mut avatars = DclGlobal::singleton().bind().avatars.clone();
                avatars
                    .bind_mut()
                    .set_scene_look(scene.scene_id, *entity, look);
                continue;
            }
            let (_godot_entity_node, mut node_3d) = godot_dcl_scene.ensure_node_3d(entity);

            let new_value = new_value.value.clone();
            let existing = node_3d.try_get_node_as::<Node>("AvatarShape");

            if new_value.is_none() {
                if let Some(mut avatar_node) = existing {
                    // Report a still-running emote before the node dies: its
                    // `emote_finished` signal is deferred and would never land, so a
                    // scene awaiting the terminal EmoteState would wait forever.
                    if let Some(terminal) = take_unfinished_emote(&mut avatar_node) {
                        scene
                            .avatar_scene_updates
                            .avatar_emote_command
                            .entry(*entity)
                            .or_default()
                            .push(terminal);
                    }
                    avatar_node.queue_free();
                    node_3d.remove_child(&avatar_node);
                }
            } else if let Some(new_value) = new_value {
                let avatar_name = new_value.name.unwrap_or("NPC".into());

                let wearables = resolve_wearables(
                    &scene.scene_entity_definition.id,
                    &scene.content_mapping,
                    &new_value.wearables,
                );
                let scene_categories = scene_categories(&wearables);
                let mut new_avatar_data = AvatarWireFormat {
                    wearables: wearables.into_iter().map(|wearable| wearable.urn).collect(),
                    force_render: (!scene_categories.is_empty()).then_some(scene_categories),
                    emotes: Some(
                        new_value
                            .emotes
                            .iter()
                            .enumerate()
                            .map(|(index, urn)| AvatarEmote {
                                slot: index as u32,
                                urn: urn.clone(),
                            })
                            .collect(),
                    ),
                    show_only_wearables: new_value.show_only_wearables.unwrap_or(false),
                    ..Default::default()
                };

                if let Some(body_shape) = new_value.body_shape {
                    new_avatar_data.body_shape = Some(body_shape);
                }
                if let Some(eye_color) = new_value.eye_color {
                    new_avatar_data.eyes = Some(color3_to_avatar_color(eye_color));
                }
                if let Some(hair_color) = new_value.hair_color {
                    new_avatar_data.hair = Some(color3_to_avatar_color(hair_color));
                }
                if let Some(skin_color) = new_value.skin_color {
                    new_avatar_data.skin = Some(color3_to_avatar_color(skin_color));
                }

                let new_avatar_data = DclAvatarWireFormat::from_gd(new_avatar_data);

                // Build AvatarShape-specific config dictionary
                let mut avatar_shape_config = VarDictionary::new();
                avatar_shape_config.set("is_avatar_shape", true);
                // Any id, not only an address: AvatarModifierArea.excludeIds matches on it.
                avatar_shape_config.set("id", new_value.id.clone());
                if let Some(expression_trigger_id) = &new_value.expression_trigger_id {
                    // Check if this is a scene emote (GLB/GLTF path)
                    let is_scene_emote = expression_trigger_id.contains(".glb")
                        || expression_trigger_id.contains(".gltf");

                    if is_scene_emote {
                        // Resolve the GLB path to hash and build a scene-emote URN
                        if let Some(emote_hash) = scene
                            .content_mapping
                            .get_scene_emote_hash(expression_trigger_id)
                        {
                            // Build URN: urn:decentraland:off-chain:scene-emote:{sceneId}-{glbHash}-{loop}
                            let scene_emote_urn = format!(
                                "urn:decentraland:off-chain:scene-emote:{}-{}-false",
                                scene.scene_entity_definition.id, emote_hash.glb_hash
                            );
                            tracing::debug!(
                                "AvatarShape expression_trigger: scene emote '{}' -> {}",
                                expression_trigger_id,
                                scene_emote_urn
                            );
                            avatar_shape_config.set("expression_trigger_id", scene_emote_urn);
                        } else {
                            tracing::warn!(
                                "AvatarShape expression_trigger: scene emote '{}' not found in content mapping",
                                expression_trigger_id
                            );
                        }
                    } else {
                        // URN or default emote - pass as-is
                        avatar_shape_config
                            .set("expression_trigger_id", expression_trigger_id.clone());
                    }
                }
                if let Some(expression_trigger_timestamp) = new_value.expression_trigger_timestamp {
                    avatar_shape_config
                        .set("expression_trigger_timestamp", expression_trigger_timestamp);
                }

                if let Some(mut avatar_node) = existing {
                    avatar_node.call_deferred(
                        "async_update_avatar",
                        &[
                            new_avatar_data.to_variant(),
                            avatar_name.to_variant(),
                            avatar_shape_config.to_variant(),
                        ],
                    );
                } else {
                    let mut new_avatar_shape = crate::scene_runner::scene_cache::packed_scene(
                        "res://src/decentraland_components/avatar/avatar.tscn",
                    )
                    .instantiate()
                    .unwrap();

                    new_avatar_shape.set("skip_process", &true.to_variant());
                    // Flag it as an AvatarShape *before* add_child fires _ready, so the
                    // nameplate gate can apply the "scene NPC with no real name -> hide"
                    // rule from frame one. Otherwise _ready runs with is_avatar_shape=false
                    // (it's only delivered by the deferred async_update_avatar below) and
                    // the default "NPC" tag flashes on screen until that deferred call lands.
                    new_avatar_shape.set("is_avatar_shape", &true.to_variant());
                    new_avatar_shape.set_name("AvatarShape");
                    add_own_visual_child(&mut node_3d, &new_avatar_shape.clone().upcast::<Node>());

                    // Remove trigger detection for AvatarShapes - scene NPCs should not trigger areas
                    new_avatar_shape.call("remove_trigger_detection", &[]);

                    // Report emote terminal states (finished/interrupted) back to this
                    // scene's AvatarEmoteCommand set. Starts are scene-authored, so only
                    // the ending is appended by the explorer.
                    let scene_id = scene.scene_id.0;
                    let entity_id = entity.as_i32();
                    let emote_finished_callable = Callable::from_fn(
                        "on_avatar_shape_emote_finished",
                        move |args: &[&Variant]| {
                            if args.len() != 3 {
                                return Variant::nil();
                            }
                            let Ok(emote_id) = args[0].try_to::<GString>() else {
                                return Variant::nil();
                            };
                            let Ok(interrupted) = args[1].try_to::<bool>() else {
                                return Variant::nil();
                            };
                            let Ok(mask) = args[2].try_to::<i64>() else {
                                return Variant::nil();
                            };

                            DclGlobal::singleton()
                                .bind()
                                .scene_runner
                                .clone()
                                .call_deferred(
                                    "on_avatar_shape_emote_finished",
                                    &[
                                        scene_id.to_variant(),
                                        entity_id.to_variant(),
                                        emote_id.to_variant(),
                                        interrupted.to_variant(),
                                        mask.to_variant(),
                                    ],
                                );

                            Variant::nil()
                        },
                    );
                    new_avatar_shape.connect("emote_finished", &emote_finished_callable);

                    new_avatar_shape.call_deferred(
                        "async_update_avatar",
                        &[
                            new_avatar_data.to_variant(),
                            avatar_name.to_variant(),
                            avatar_shape_config.to_variant(),
                        ],
                    );
                }
            }
        }
    }
}

pub fn update_avatar_shape_emote_command(scene: &mut Scene, crdt_state: &mut SceneCrdtState) {
    let godot_dcl_scene = &mut scene.godot_dcl_scene;
    let dirty_gos_components = &scene.current_dirty.gos_components;
    let avatar_shape_component =
        SceneCrdtStateProtoComponents::get_avatar_emote_command(crdt_state);

    if let Some(avatar_emote_command_dirty) =
        dirty_gos_components.get(&SceneComponentId::AVATAR_EMOTE_COMMAND)
    {
        for (entity, new_entries_count) in avatar_emote_command_dirty.iter() {
            let Some(emotes) = avatar_shape_component.get(entity) else {
                continue;
            };
            if emotes.is_empty() {
                continue;
            }
            let Some(node_3d) = godot_dcl_scene.get_node_or_null_3d(entity) else {
                continue;
            };

            let Some(mut avatar_node) = node_3d.try_get_node_as::<Node>("AvatarShape") else {
                continue;
            };

            // Among the newly appended entries, play the newest ES_STARTED one.
            // Terminal entries (ES_FINISHED / ES_INTERRUPTED) are appended by the
            // explorer itself to report playback ending — replaying those would
            // re-trigger the emote in a loop.
            let Some(emote) = emotes.iter().rev().take(*new_entries_count).find(|emote| {
                emote
                    .state
                    .is_none_or(|state| state == EmoteState::EsStarted as i32)
            }) else {
                continue;
            };

            let local_emote = emote.emote_urn.contains(".glb") || emote.emote_urn.contains(".gltf");
            tracing::debug!(
                "AvatarEmoteCommand: emote_urn={}, loop={}, is_local={}",
                emote.emote_urn,
                emote.r#loop,
                local_emote
            );

            if local_emote {
                let Some(emote_hash) = scene.content_mapping.get_scene_emote_hash(&emote.emote_urn)
                else {
                    tracing::warn!(
                        "AvatarEmoteCommand: scene emote '{}' not found in content mapping",
                        emote.emote_urn
                    );
                    continue;
                };

                // Build scene-emote URN (same format used for comms)
                let scene_emote_urn = format!(
                    "urn:decentraland:off-chain:scene-emote:{}-{}-{}",
                    scene.scene_entity_definition.id, emote_hash.glb_hash, emote.r#loop
                );

                tracing::debug!(
                    "AvatarEmoteCommand: playing scene emote urn={}, glb_hash={}, audio_hash={:?}",
                    scene_emote_urn,
                    emote_hash.glb_hash,
                    emote_hash.audio_hash
                );

                // Register content URL for this scene (so GDScript can look it up)
                avatar_node.call_deferred(
                    "register_scene_emote_content",
                    &[
                        scene.scene_entity_definition.id.to_godot().to_variant(),
                        scene.content_mapping.base_url.to_godot().to_variant(),
                        emote_hash.glb_hash.to_godot().to_variant(),
                        emote_hash
                            .audio_hash
                            .as_deref()
                            .unwrap_or_default()
                            .to_godot()
                            .to_variant(),
                    ],
                );

                // Call the SAME function as wearable emotes!
                avatar_node.call_deferred(
                    "async_play_emote",
                    &[
                        scene_emote_urn.to_variant(),
                        crate::avatars::emote_mask::internal_from_component_mask(emote.mask)
                            .to_variant(),
                    ],
                );
            } else {
                tracing::debug!(
                    "AvatarEmoteCommand: playing wearable emote urn={}",
                    emote.emote_urn
                );
                avatar_node.call_deferred(
                    "async_play_emote",
                    &[
                        emote.emote_urn.to_variant(),
                        crate::avatars::emote_mask::internal_from_component_mask(emote.mask)
                            .to_variant(),
                    ],
                );
            }
        }
    }
}
