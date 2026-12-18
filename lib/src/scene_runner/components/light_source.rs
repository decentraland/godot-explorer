use std::time::Instant;

use crate::{
    content::content_mapping::ContentMappingAndUrlRef,
    dcl::{
        components::{
            proto_components::{
                common::texture_union,
                sdk::components::{pb_light_source, PbLightSource},
            },
            SceneComponentId,
        },
        crdt::{
            last_write_wins::LastWriteWinsComponentOperation, SceneCrdtState,
            SceneCrdtStateProtoComponents,
        },
    },
    scene_runner::{godot_dcl_scene::add_own_visual_child, scene::Scene},
};

use godot::{classes::Node, prelude::*};

const DEBUG_DCL_LIGHTS_LOG: bool = false;

fn fmt_v3(v: Vector3) -> String {
    format!("({}, {}, {})", v.x, v.y, v.z)
}

fn projector_url(src: &str, mapping: &ContentMappingAndUrlRef) -> String {
    let is_remote = |path: &str| path.starts_with("https://") || path.starts_with("http://");
    if is_remote(src) {
        return src.to_owned();
    }
    mapping
        .get_hash(src)
        .filter(|_| is_remote(&mapping.base_url))
        .map(|hash| format!("{}{hash}", mapping.base_url))
        .unwrap_or_default()
}

pub fn create_or_update_light(
    content_mapping: &ContentMappingAndUrlRef,
    entity_node: &Gd<Node3D>,
    light_node: &mut Gd<Node3D>,
    light: &PbLightSource,
    entity_debug_name: &str,
) {
    let color = light.color.as_ref();

    let r = color.map(|c| c.r).unwrap_or(1.0);
    let g = color.map(|c| c.g).unwrap_or(1.0);
    let b = color.map(|c| c.b).unwrap_or(1.0);

    let color_variant = Color::from_rgb(r, g, b).to_variant();

    // Proto defaults: intensity 16000 (candela); range -1 means "auto",
    // computed as pow(intensity, 0.25) — same as the Unity reference client.
    let intensity = light.intensity.unwrap_or(16000.0);
    let range = match light.range {
        Some(r) if r >= 0.0 => r,
        _ => intensity.powf(0.25),
    };

    let mut projector_src = String::new();
    let mut projector_texture_path = String::new();
    let mut has_shadow_mask_texture = false;

    // SDK `active` field (default true): maps to the runtime enable flag so a
    // scene can switch a light off without removing the component.
    let active = light.active.unwrap_or(true);
    light_node.call("set_light_enabled", &[active.to_variant()]);

    // Proto default shadow=false: lights only cast when the scene opts in.
    let shadow = light.shadow.unwrap_or(false);
    light_node.call("set_shadow_enabled", &[shadow.to_variant()]);

    if let Some(texture_union) = light.shadow_mask_texture.as_ref() {
        has_shadow_mask_texture = true;

        if let Some(texture_union::Tex::Texture(texture)) = texture_union.tex.as_ref() {
            let src = texture.src.clone();
            projector_src = src.clone();

            if !src.is_empty() {
                let texture_path = projector_url(&src, content_mapping);

                projector_texture_path = texture_path.clone();

                // Always keep the authored source path for debug/display purposes.
                light_node.call(
                    "set_projector_texture_display_path",
                    &[projector_src.to_variant()],
                );

                let current_path = light_node
                    .call("get_projector_texture_path", &[])
                    .try_to::<String>()
                    .unwrap_or_default();

                if current_path != texture_path {
                    light_node.call(
                        "set_projector_texture",
                        &[texture_path.to_variant(), projector_src.to_variant()],
                    );
                }
            }
        }
    } else {
        // The update removed the shadow mask: clear any projector texture
        // left over from a previous value of this component.
        let current_path = light_node
            .call("get_projector_texture_path", &[])
            .try_to::<String>()
            .unwrap_or_default();
        if !current_path.is_empty() && current_path != "res://assets/white_pixel.png" {
            light_node.call("set_projector_texture", &["".to_variant()]);
        }
    }

    let light_type_debug = match light.r#type.as_ref() {
        Some(pb_light_source::Type::Spot(_)) => "spot",
        Some(pb_light_source::Type::Point(_)) => "point",
        _ => "point/default",
    };

    let mut inner_angle_debug: Option<f32> = None;
    let mut outer_angle_debug: Option<f32> = None;

    if let Some(pb_light_source::Type::Spot(spot)) = light.r#type.as_ref() {
        inner_angle_debug = Some(spot.inner_angle.unwrap_or(0.0));
        outer_angle_debug = Some(spot.outer_angle.unwrap_or(30.0));
    }

    if DEBUG_DCL_LIGHTS_LOG {
        let entity_local_position = entity_node.get_position();
        let entity_local_rotation = entity_node.get_rotation_degrees();
        let entity_global_position = entity_node.get_global_position();
        let entity_global_rotation = entity_node.get_global_rotation_degrees();
        let entity_scale = entity_node.get_scale();

        let light_local_position = light_node.get_position();
        let light_local_rotation = light_node.get_rotation_degrees();
        let light_scale = light_node.get_scale();

        godot_print!(
            "[DCL LIGHTS] entity={} type={} \
             color=({}, {}, {}) intensity={} range={} \
             inner_angle={:?} outer_angle={:?} \
             texture_src=\"{}\" texture_path=\"{}\" has_shadow_mask_texture={} shadow_enabled=true \
             entity_local_position={} entity_local_rotation={} entity_global_position={} entity_global_rotation={} entity_scale={} \
             light_node_local_position={} light_node_local_rotation={} light_node_scale={}",
            entity_debug_name,
            light_type_debug,
            r,
            g,
            b,
            intensity,
            range,
            inner_angle_debug,
            outer_angle_debug,
            projector_src,
            projector_texture_path,
            has_shadow_mask_texture,
            fmt_v3(entity_local_position),
            fmt_v3(entity_local_rotation),
            fmt_v3(entity_global_position),
            fmt_v3(entity_global_rotation),
            fmt_v3(entity_scale),
            fmt_v3(light_local_position),
            fmt_v3(light_local_rotation),
            fmt_v3(light_scale),
        );
    }

    match light.r#type.as_ref() {
        Some(pb_light_source::Type::Spot(spot)) => {
            let inner_angle = spot.inner_angle.unwrap_or(0.0);
            let outer_angle = spot.outer_angle.unwrap_or(30.0);

            light_node.call(
                "set_spot",
                &[
                    color_variant,
                    intensity.to_variant(),
                    range.to_variant(),
                    inner_angle.to_variant(),
                    outer_angle.to_variant(),
                ],
            );
        }
        Some(pb_light_source::Type::Point(_point)) => {
            light_node.call(
                "set_point",
                &[color_variant, intensity.to_variant(), range.to_variant()],
            );
        }
        _ => {
            light_node.call(
                "set_point",
                &[color_variant, intensity.to_variant(), range.to_variant()],
            );
        }
    }
}

pub fn update_light_source(
    scene: &mut Scene,
    crdt_state: &mut SceneCrdtState,
    ref_time: &Instant,
    end_time_us: i64,
) -> bool {
    let mut updated_count = 0;
    let mut current_time_us;

    let content_mapping = scene.content_mapping.clone();
    let godot_dcl_scene = &mut scene.godot_dcl_scene;

    let light_source_dirty = scene
        .current_dirty
        .lww_components
        .remove(&SceneComponentId::LIGHT_SOURCE);

    if let Some(mut light_source_dirty) = light_source_dirty {
        let light_source_component = SceneCrdtStateProtoComponents::get_light_source(crdt_state);

        for entity in light_source_dirty.iter() {
            let Some(new_value) = light_source_component.get(entity) else {
                updated_count += 1;
                continue;
            };
            let (_godot_entity_node, mut node_3d) = godot_dcl_scene.ensure_node_3d(entity);

            let light_value = new_value.value.clone();
            let existing = node_3d.try_get_node_as::<Node3D>("LightSource");

            match light_value {
                None => {
                    if DEBUG_DCL_LIGHTS_LOG {
                        godot_print!(
                            "[DCL LIGHTS] entity={:?} removed=true entity_global_position={} entity_global_rotation={}",
                            entity,
                            fmt_v3(node_3d.get_global_position()),
                            fmt_v3(node_3d.get_global_rotation_degrees()),
                        );
                    }

                    if let Some(mut light_node) = existing {
                        light_node.call("remove_light", &[]);
                        node_3d.remove_child(&light_node.clone().upcast::<Node>());
                        light_node.queue_free();
                    }
                }
                Some(light_value) => {
                    let mut light_node = match existing {
                        Some(light_node) => light_node,
                        None => {
                            let scene = crate::scene_runner::scene_cache::packed_scene(
                                "res://src/decentraland_components/light_source_component.tscn",
                            );

                            let mut new_light_node = scene.instantiate().unwrap().cast::<Node3D>();
                            new_light_node.set_name("LightSource");
                            // Important:
                            // Add the node to the tree first so Godot runs _ready()
                            // before setting texture or debug display data.
                            add_own_visual_child(
                                &mut node_3d,
                                &new_light_node.clone().upcast::<Node>(),
                            );

                            new_light_node
                        }
                    };

                    create_or_update_light(
                        &content_mapping,
                        &node_3d,
                        &mut light_node,
                        &light_value,
                        &format!("{:?}", entity),
                    );
                }
            }

            updated_count += 1;
            current_time_us = (std::time::Instant::now() - *ref_time).as_micros() as i64;

            if current_time_us > end_time_us {
                break;
            }
        }

        if updated_count < light_source_dirty.len() {
            light_source_dirty.drain(0..updated_count);

            scene
                .current_dirty
                .lww_components
                .insert(SceneComponentId::LIGHT_SOURCE, light_source_dirty);

            return false;
        }
    }

    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projector_rejects_unmapped_local_paths() {
        use crate::content::content_mapping::ContentMappingAndUrl;
        use crate::dcl::common::content_entity::TypedIpfsRef;
        let mapping =
            ContentMappingAndUrlRef::new(ContentMappingAndUrl::from_base_url_and_content(
                "https://example.org/".into(),
                vec![TypedIpfsRef {
                    file: "mapped.png".into(),
                    hash: "texture".into(),
                }],
            ));
        assert_eq!(
            projector_url("mapped.png", &mapping),
            "https://example.org/texture"
        );
        for path in ["user://content/mask.tres", "res://mask.png", "mask.png"] {
            assert!(projector_url(path, &mapping).is_empty());
        }
        let url = "https://example.org/mask.png";
        assert_eq!(projector_url(url, &mapping), url);
    }
}
