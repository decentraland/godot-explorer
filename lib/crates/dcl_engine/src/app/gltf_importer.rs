//! Rewrites a glTF's external references before Godot imports it: with a placeholder it swaps
//! every image and buffer for a stand-in and records them as dependencies; otherwise it maps the
//! URIs through the scene's content mapping.

use godot::classes::{GltfDocumentExtension, GltfState, IGltfDocumentExtension};
use godot::global::Error;
use godot::prelude::*;

const PLACEHOLDER_IMAGE: &str = "decentraland_logo.png";
const PLACEHOLDER_BUFFER: &str = "empty_buffer.bin";
const KTX2_PLACEHOLDER_PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

#[derive(GodotClass)]
#[class(tool, base=GltfDocumentExtension, init)]
pub struct CustomGltfImporter {
    base: Base<GltfDocumentExtension>,
}

/// An external URI is any non-empty one that is not an inline `data:` blob.
pub fn is_external(uri: &str) -> bool {
    !uri.is_empty() && !uri.starts_with("data:")
}

fn is_ktx2(uri: &str, mime_type: &str) -> bool {
    mime_type == "image/ktx2"
        || std::path::Path::new(uri)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("ktx2"))
}

/// The `uri` of each entry of `json[key]`, as the dictionaries Godot parsed.
fn entries(json: &VarDictionary, key: &str) -> Vec<VarDictionary> {
    json.get(key)
        .and_then(|v| v.try_to::<VarArray>().ok())
        .map(|a| a.iter_shared().filter_map(|v| v.try_to().ok()).collect())
        .unwrap_or_default()
}

fn uri_of(entry: &VarDictionary) -> String {
    entry
        .get("uri")
        .and_then(|v| v.try_to::<GString>().ok())
        .map(|s| s.to_string())
        .unwrap_or_default()
}

#[godot_api]
impl IGltfDocumentExtension for CustomGltfImporter {
    fn import_preflight(
        &mut self,
        state: Option<Gd<GltfState>>,
        _extensions: PackedStringArray,
    ) -> Error {
        let Some(mut state) = state else {
            return Error::ERR_INVALID_PARAMETER;
        };
        let json = state.get_json();
        let placeholder = state.get_additional_data("placeholder_image");
        if !placeholder.is_nil() && placeholder.booleanize() {
            let mut dependencies = PackedStringArray::new();
            for (key, stand_in) in [
                ("images", PLACEHOLDER_IMAGE),
                ("buffers", PLACEHOLDER_BUFFER),
            ] {
                for mut entry in entries(&json, key) {
                    let uri = uri_of(&entry);
                    if is_external(&uri) {
                        dependencies.push(uri.as_str());
                        entry.set("uri", stand_in);
                    }
                }
            }
            state.set_additional_data("dependencies", &dependencies.to_variant());
        } else if !state.get_additional_data("base_path").is_nil() {
            let mappings = state
                .get_additional_data("mappings")
                .try_to::<VarDictionary>()
                .unwrap_or_default();
            let mut ktx2_sources = VarDictionary::new();
            for key in ["images", "buffers"] {
                for (index, mut entry) in entries(&json, key).into_iter().enumerate() {
                    let uri = uri_of(&entry);
                    if is_external(&uri) {
                        let mut mapped = mappings
                            .get(uri.as_str())
                            .unwrap_or_else(|| uri.to_variant());
                        let mime_type = entry
                            .get("mimeType")
                            .and_then(|v| v.try_to::<GString>().ok())
                            .unwrap_or_default();
                        if key == "images" && is_ktx2(&uri, &mime_type.to_string()) {
                            // The importer cannot decode KTX2 from an extension-less cache file; it
                            // gets a 1x1 PNG so the material has a texture, and Rust swaps in the
                            // real image.
                            ktx2_sources.set(index as i64, &mapped);
                            entry.set("mimeType", "image/png");
                            mapped = KTX2_PLACEHOLDER_PNG.to_variant();
                        }
                        entry.set("uri", &mapped);
                    }
                }
            }
            state.set_additional_data("ktx2_sources", &ktx2_sources.to_variant());
        }
        Error::OK
    }
}

#[cfg(test)]
mod tests {
    use super::{is_external, is_ktx2};

    #[test]
    fn inline_and_empty_uris_are_not_external() {
        assert!(is_external("texture.png"));
        assert!(!is_external(""));
        assert!(!is_external("data:image/png;base64,AAAA"));
    }

    #[test]
    fn ktx2_by_mime_type_or_extension() {
        assert!(is_ktx2("bafkreihash", "image/ktx2"));
        assert!(is_ktx2("textures/albedo.KTX2", ""));
        assert!(!is_ktx2("textures/albedo.png", "image/png"));
        assert!(!is_ktx2("ktx2/albedo", ""));
    }
}
