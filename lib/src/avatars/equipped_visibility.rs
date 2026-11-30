use std::collections::HashMap;

use godot::prelude::*;

use super::avatar_scene::AvatarScene;
use crate::{
    comms::profile::UserProfile,
    dcl::{
        components::SceneEntityId,
        crdt::{last_write_wins::LastWriteWinsComponentOperation, SceneCrdtStateProtoComponents},
    },
    godot_classes::{dcl_global::DclGlobal, promise::Promise},
};

/// Same order as `Wearables.Categories.HIDING_PRIORITY` in wearables.gd, which renders the avatar.
const HIDING_PRIORITY: [&str; 18] = [
    "skin",
    "upper_body",
    "hands_wear",
    "lower_body",
    "feet",
    "helmet",
    "hat",
    "top_head",
    "mask",
    "eyewear",
    "earring",
    "tiara",
    "hair",
    "eyebrows",
    "eyes",
    "mouth",
    "facial_hair",
    "body_shape",
];

/// The category and hides list of an outfit item that loaded for the body shape.
struct OutfitItem {
    category: String,
    hides: Vec<String>,
}

/// Whether each item of `outfit` is visible once hides, replaces and force render apply, as
/// `get_curated_wearable_list` in wearables.gd composes it. `outfit[0]` is the body shape, seeded
/// before the wearables; nothing renders without it. Of two items with the same category the
/// later one is used.
fn visibility(outfit: &[Option<OutfitItem>], force_render: &[String]) -> Vec<bool> {
    if outfit.first().is_none_or(Option::is_none) {
        return vec![false; outfit.len()];
    }
    let mut used: HashMap<&str, usize> = HashMap::new();
    for (index, item) in outfit.iter().enumerate() {
        if let Some(item) = item {
            used.insert(&item.category, index);
        }
    }

    let mut hidden: Vec<&str> = Vec::new();
    for priority_category in HIDING_PRIORITY {
        if hidden.contains(&priority_category) {
            continue;
        }
        let Some(item) = used
            .get(priority_category)
            .and_then(|index| outfit[*index].as_ref())
        else {
            continue;
        };
        for category in &item.hides {
            if !hidden.contains(&category.as_str()) {
                hidden.push(category);
            }
        }
    }
    hidden.retain(|category| !force_render.iter().any(|forced| forced == category));

    outfit
        .iter()
        .enumerate()
        .map(|(index, item)| {
            item.as_ref().is_some_and(|item| {
                used.get(item.category.as_str()) == Some(&index)
                    && !hidden.contains(&item.category.as_str())
            })
        })
        .collect()
}

/// Whether each wearable of a profile outfit is visible. A wearable that did not load, or has
/// no representation for the body shape, is not visible.
fn outfit_visibility(body_shape: &str, wearables: &[String], force_render: &[String]) -> Vec<bool> {
    let mut content_provider = DclGlobal::singleton().bind().content_provider.clone();
    let outfit: Vec<Option<OutfitItem>> = {
        let mut content_provider = content_provider.bind_mut();
        std::iter::once(body_shape)
            .chain(wearables.iter().map(String::as_str))
            .map(|urn| {
                let definition = content_provider
                    .get_wearable(GString::from(urn))
                    .filter(|definition| definition.bind()._is_valid_wearable(body_shape, true))?;
                let definition = definition.bind();
                Some(OutfitItem {
                    category: definition.get_category().to_string(),
                    hides: definition
                        .get_hides_list(body_shape.to_string())
                        .as_slice()
                        .iter()
                        .map(GString::to_string)
                        .collect(),
                })
            })
            .collect()
    };
    let mut visible = visibility(&outfit, force_render);
    visible.remove(0);
    visible
}

impl AvatarScene {
    /// Starts resolving `AvatarEquippedData.wearables[].visible` for the outfit of `profile`. It
    /// is computed from the profile, not from the rendered avatar, so a scene look does not change it.
    pub(super) fn request_equipped_visibility(
        &mut self,
        entity: SceneEntityId,
        profile: &UserProfile,
    ) {
        let avatar = &profile.content.avatar;
        let urns = VarArray::from_iter(
            avatar
                .body_shape
                .iter()
                .chain(&avatar.wearables)
                .map(|urn| urn.to_variant()),
        );
        let global = DclGlobal::singleton();
        let content_url = global.bind().get_realm().bind().get_profile_content_url();
        let mut content_provider = global.bind().content_provider.clone();
        let promises = content_provider
            .bind_mut()
            .fetch_wearables(urns, content_url);
        self.pending_equipped_visibility.insert(
            entity,
            promises
                .iter_shared()
                .map(|promise| promise.instance_id())
                .collect(),
        );
    }

    /// Runs every frame: writes the visibility of the outfits whose wearables all loaded or failed.
    pub(super) fn resolve_pending_equipped_visibility(&mut self) {
        if self.pending_equipped_visibility.is_empty() {
            return;
        }
        let resolved: Vec<SceneEntityId> = self
            .pending_equipped_visibility
            .iter()
            .filter(|(_, promises)| {
                promises.iter().all(|id| {
                    Gd::<Promise>::try_from_instance_id(*id)
                        .map_or(true, |promise| promise.bind().is_resolved())
                })
            })
            .map(|(entity, _)| *entity)
            .collect();
        for entity in resolved {
            self.pending_equipped_visibility.remove(&entity);
            self.write_equipped_visibility(entity);
        }
    }

    fn write_equipped_visibility(&mut self, entity: SceneEntityId) {
        let Some(profile) = self.last_updated_profile.get(&entity) else {
            return;
        };
        let Some(mut data) =
            SceneCrdtStateProtoComponents::get_avatar_equipped_data(&self.crdt_state)
                .get(&entity)
                .and_then(|value| value.value.clone())
        else {
            return;
        };
        let avatar = &profile.content.avatar;
        let visibility = outfit_visibility(
            avatar.body_shape.as_deref().unwrap_or_default(),
            &avatar.wearables,
            avatar.force_render.as_deref().unwrap_or_default(),
        );
        let before = data.clone();
        for (wearable, visible) in data.wearables.iter_mut().zip(visibility) {
            wearable.visible = Some(visible);
        }
        if data == before {
            return;
        }

        let mut scene_runner = DclGlobal::singleton().bind().scene_runner.clone();
        for (_, scene) in scene_runner.bind_mut().get_all_scenes_mut().iter_mut() {
            scene
                .avatar_scene_updates
                .avatar_equipped_data
                .insert(entity, data.clone());
        }
        SceneCrdtStateProtoComponents::get_avatar_equipped_data_mut(&mut self.crdt_state)
            .put(entity, Some(data));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(category: &str, hides: &[&str]) -> Option<OutfitItem> {
        Some(OutfitItem {
            category: category.to_string(),
            hides: hides.iter().map(|hide| hide.to_string()).collect(),
        })
    }

    #[test]
    fn hides_follow_the_priority_and_force_render() {
        let body_shape = || item("body_shape", &["eyewear"]);
        let outfit = [
            body_shape(),
            item("hat", &["upper_body"]),
            item("upper_body", &["hat"]),
            item("eyewear", &[]),
            None,
        ];
        // upper_body comes before hat, so the hat is hidden and its hides do not apply.
        assert_eq!(visibility(&outfit, &[]), [true, false, true, false, false]);
        assert_eq!(
            visibility(&outfit, &["eyewear".to_string()]),
            [true, false, true, true, false]
        );
    }

    #[test]
    fn the_later_wearable_of_a_category_is_used() {
        let outfit = [item("body_shape", &[]), item("hat", &[]), item("hat", &[])];
        assert_eq!(visibility(&outfit, &[]), [true, false, true]);
    }

    #[test]
    fn nothing_is_visible_without_the_body_shape() {
        assert_eq!(visibility(&[None, item("hat", &[])], &[]), [false, false]);
    }
}
