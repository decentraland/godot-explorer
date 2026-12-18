use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
};

use godot::prelude::*;

use crate::avatars::scene_emote::SceneEmoteHash;
use crate::content::cache_file_name::cache_file_name;
use crate::content::font::admit_font_load;
use crate::dcl::common::content_entity::TypedIpfsRef;

#[derive(Debug, Default)]
pub struct ContentMappingAndUrl {
    pub base_url: String,

    // This field is private because in the constructor
    //  all the `keys` are converted to lowercase
    // So the only way to access it is through the `get_hash` method
    //  which converts the input to lowercase
    content: HashMap<String, String>,

    /// Custom font loads started by this scene, per font cache key.
    font_loads: Mutex<HashMap<String, u8>>,
}

impl ContentMappingAndUrl {
    pub fn new() -> Self {
        Default::default()
    }

    pub fn from_base_url_and_content(base_url: String, content: Vec<TypedIpfsRef>) -> Self {
        ContentMappingAndUrl {
            base_url,
            content: content
                .into_iter()
                .map(|v| (v.file.to_lowercase(), v.hash))
                .collect(),
            ..Default::default()
        }
    }

    pub fn get_hash(&self, file: &str) -> Option<&String> {
        let file = file.to_lowercase();
        self.content.get(&file)
    }

    /// Get scene emote data for an emote file.
    /// Returns GLB hash and searches for associated audio file by extension.
    pub fn get_scene_emote_hash(&self, emote_file: &str) -> Option<SceneEmoteHash> {
        // Get the GLB hash
        let glb_hash = self.get_hash(emote_file)?.clone();

        // Find audio file with same base name but audio extension
        let emote_file_lower = emote_file.to_lowercase();
        let base_name = emote_file_lower
            .strip_suffix(".glb")
            .or_else(|| emote_file_lower.strip_suffix(".gltf"))
            .unwrap_or(&emote_file_lower);

        let audio_hash = self.find_audio_for_base_name(base_name);

        tracing::debug!(
            "get_scene_emote_hash: file={}, glb_hash={}, base_name={}, audio_hash={:?}",
            emote_file,
            glb_hash,
            base_name,
            audio_hash
        );

        Some(SceneEmoteHash::new(glb_hash, audio_hash))
    }

    /// Get scene emote data when only the GLB *hash* is known — e.g. a scene-emote
    /// URN received from a remote player, which carries the hash but not the file path.
    /// Reverse-looks-up the glb/gltf file for that hash, then resolves its sibling audio.
    pub fn get_scene_emote_hash_by_glb_hash(&self, glb_hash: &str) -> Option<SceneEmoteHash> {
        let file = self
            .content
            .iter()
            .find(|(file, hash)| {
                hash.as_str() == glb_hash && (file.ends_with(".glb") || file.ends_with(".gltf"))
            })
            .map(|(file, _)| file.clone())?;
        self.get_scene_emote_hash(&file)
    }

    /// Find audio file hash for a given base name (without extension).
    /// Searches for .mp3 or .ogg files with the same base name.
    fn find_audio_for_base_name(&self, base_name: &str) -> Option<String> {
        // Try common audio extensions
        for ext in &[".mp3", ".ogg"] {
            let audio_file = format!("{}{}", base_name, ext);
            if let Some(hash) = self.content.get(&audio_file) {
                tracing::debug!(
                    "find_audio_for_base_name: found audio file={}, hash={}",
                    audio_file,
                    hash
                );
                return Some(hash.clone());
            }
        }
        tracing::debug!(
            "find_audio_for_base_name: no audio found for base_name={}",
            base_name
        );
        None
    }

    /// Whether this scene may start another load of a custom font, within its budget.
    pub fn admit_font_load(&self, cache_key: &str) -> bool {
        admit_font_load(&mut self.font_loads.lock().unwrap(), cache_key)
    }

    pub fn files(&self) -> &HashMap<String, String> {
        &self.content
    }

    /// Match the provider's pending cache keys without waiting on unrelated profile downloads.
    pub(super) fn has_pending_files<'a>(&self, keys: impl Iterator<Item = &'a str>) -> bool {
        let mut hashes = HashSet::new();
        let mut wearables = HashSet::new();
        for key in keys {
            hashes.insert(key);
            if let Some(id) = key.strip_prefix("wearable_") {
                hashes.insert(id);
                // Scene wearable IDs append a path digest to the lowercased hash.
                if let Some((hash, _)) = id.rsplit_once('-') {
                    wearables.insert(hash);
                }
            } else if let Some(id) = key.strip_prefix("emote_") {
                hashes.insert(id);
                hashes.insert(id.strip_suffix("_rt").unwrap_or(id));
            } else if let Some((hash, _)) = key.rsplit_once("_q") {
                hashes.insert(hash);
            }
            for prefix in ["file_", "scene_", "font_", "font_msdf_"] {
                if let Some(hash) = key.strip_prefix(prefix) {
                    hashes.insert(hash);
                }
            }
        }
        !hashes.is_empty()
            && self.content.values().any(|hash| {
                hashes.contains(hash.as_str())
                    || hashes.contains(cache_file_name(hash).as_ref())
                    || (!wearables.is_empty() && wearables.contains(hash.to_lowercase().as_str()))
            })
    }

    /// Copy of this mapping with a single entry replaced (`Some(hash)`) or
    /// dropped (`None`).
    ///
    /// Copy-on-write because the mapping is shared as an `Arc` across the scene,
    /// its entity definition and every in-flight content request: mutating in
    /// place would need interior mutability everywhere. Only the preview
    /// hot-reload path uses this, once per changed file, so the clone is cheap
    /// relative to re-fetching the asset.
    pub fn with_entry(&self, file: &str, hash: Option<&str>) -> Self {
        let file = file.to_lowercase();
        let mut content = self.content.clone();
        match hash {
            Some(hash) => {
                content.insert(file, hash.to_string());
            }
            None => {
                content.remove(&file);
            }
        }
        ContentMappingAndUrl {
            base_url: self.base_url.clone(),
            content,
            ..Default::default()
        }
    }
}

pub type ContentMappingAndUrlRef = Arc<ContentMappingAndUrl>;
#[derive(GodotClass)]
#[class(base=RefCounted)]
pub struct DclContentMappingAndUrl {
    inner: ContentMappingAndUrlRef,
}

#[godot_api]
impl IRefCounted for DclContentMappingAndUrl {
    fn init(_base: Base<RefCounted>) -> Self {
        DclContentMappingAndUrl {
            inner: Arc::new(ContentMappingAndUrl::new()),
        }
    }
}

#[godot_api]
impl DclContentMappingAndUrl {
    #[func]
    fn from_values(base_url: GString, dict: VarDictionary) -> Gd<DclContentMappingAndUrl> {
        let mut value = ContentMappingAndUrl::new();

        value.base_url = base_url.to_string();
        value.content = HashMap::from_iter(
            dict.iter_shared()
                .map(|(k, v)| (k.to_string().to_lowercase(), v.to_string())),
        );

        Gd::from_init_fn(|_base| DclContentMappingAndUrl {
            inner: Arc::new(value),
        })
    }

    #[func]
    pub fn get_base_url(&self) -> GString {
        self.inner.base_url.to_godot()
    }

    #[func]
    pub fn get_hash(&self, file: GString) -> GString {
        let file = file.to_string().to_lowercase();
        self.inner
            .content
            .get(&file)
            .unwrap_or(&"".to_string())
            .into()
    }

    #[func]
    pub fn get_files(&self) -> PackedStringArray {
        PackedStringArray::from_iter(self.inner.content.keys().map(|k| k.into()))
    }
}

impl DclContentMappingAndUrl {
    pub fn get_content_mapping(&self) -> ContentMappingAndUrlRef {
        self.inner.clone()
    }

    pub fn from_ref(ref_: ContentMappingAndUrlRef) -> Gd<DclContentMappingAndUrl> {
        Gd::from_init_fn(move |_base| DclContentMappingAndUrl { inner: ref_ })
    }

    pub fn empty() -> Gd<DclContentMappingAndUrl> {
        Gd::from_init_fn(move |_base| DclContentMappingAndUrl {
            inner: Arc::new(ContentMappingAndUrl::new()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mapping_with(files: &[(&str, &str)]) -> ContentMappingAndUrl {
        ContentMappingAndUrl::from_base_url_and_content(
            "http://localhost:8001/content/contents/".into(),
            files
                .iter()
                .map(|(file, hash)| TypedIpfsRef {
                    file: file.to_string(),
                    hash: hash.to_string(),
                })
                .collect(),
        )
    }

    #[test]
    fn pending_files_match_mapped_downloads_not_unrelated_promises() {
        let mapping = mapping_with(&[("item.glb", "A-b_C"), ("long.bin", "path/with/slashes")]);
        for key in [
            "A-b_C",
            "file_A-b_C",
            "scene_A-b_C",
            "A-b_C_q2",
            "emote_A-b_C",
            "emote_A-b_C_rt",
            "wearable_a-b_c-1234abcd",
            "font_A-b_C",
            "font_msdf_A-b_C",
        ] {
            assert!(mapping.has_pending_files([key].into_iter()), "{key}");
        }
        let raw = format!("file_{}", cache_file_name("path/with/slashes"));
        assert!(mapping.has_pending_files([raw.as_str()].into_iter()));
        assert!(!mapping.has_pending_files(["file_A-b_CD", "profile_A-b_C"].into_iter()));
        assert!(!mapping.has_pending_files(std::iter::empty()));
    }

    #[test]
    fn scene_emote_by_glb_hash_finds_file_and_audio() {
        // Preview-style hashes contain '-' — the reverse lookup must be exact.
        let mapping = mapping_with(&[
            ("assets/models/animations/k_intro_emote.glb", "b64-aGFzaA=="),
            ("assets/models/animations/k_intro_emote.mp3", "b64-YXVkaW8="),
            ("assets/models/other.glb", "b64-b3RoZXI="),
        ]);

        let hash = mapping
            .get_scene_emote_hash_by_glb_hash("b64-aGFzaA==")
            .expect("glb hash should resolve");
        assert_eq!(hash.glb_hash, "b64-aGFzaA==");
        assert_eq!(hash.audio_hash.as_deref(), Some("b64-YXVkaW8="));
    }

    #[test]
    fn scene_emote_by_glb_hash_without_audio() {
        let mapping = mapping_with(&[("emote.glb", "bafkreihash")]);
        let hash = mapping
            .get_scene_emote_hash_by_glb_hash("bafkreihash")
            .expect("glb hash should resolve");
        assert_eq!(hash.audio_hash, None);
    }

    #[test]
    fn scene_emote_by_glb_hash_unknown_hash() {
        let mapping = mapping_with(&[("emote.glb", "bafkreihash")]);
        assert!(mapping
            .get_scene_emote_hash_by_glb_hash("missing")
            .is_none());
    }

    #[test]
    fn scene_emote_by_glb_hash_ignores_non_gltf_files() {
        // A hash that belongs to a non-model file must not resolve as an emote.
        let mapping = mapping_with(&[("emote.mp3", "bafkreiaudio")]);
        assert!(mapping
            .get_scene_emote_hash_by_glb_hash("bafkreiaudio")
            .is_none());
    }
}
