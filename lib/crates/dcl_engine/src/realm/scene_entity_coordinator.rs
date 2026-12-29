//! Scene Entity Coordinator
//!
//! Manages scene discovery, fetching, and loading for Decentraland realms.
//!
//! # Loading Modes
//!
//! ## City Mode (`should_load_city_scenes = true`)
//! - Used for Genesis City and large open worlds
//! - Dynamically loads scenes in a radius around the player's position
//! - Requests scene data by coordinate from the realm's entities/active endpoint
//! - Manages inner parcels (loadable) and outer parcels (keep-alive) based on distance
//!
//! ## Floating Islands Mode (`should_load_city_scenes = false`)
//! - Used for custom realms with specific scenes
//! - Loads only explicitly configured scenes from realm's `scenesUrn` config
//! - Scenes remain loaded regardless of player position
//! - Falls back to coordinate-based loading only when no fixed scenes are configured
//!
//! ## Worlds (`set_world_scenes`)
//! - The world's listing maps its parcels to its scenes up front
//! - Scenes load by position with the city's radius logic; only their definitions are fetched
//!
//! # Data Flow
//!
//! 1. Configuration: `config()` sets up realm URLs and clears caches
//! 2. Scene Registration: `set_fixed_desired_entities_urns()` registers scenes to load
//! 3. Position Update: `update_position()` triggers scene requests based on mode
//! 4. Async Responses: `_update()` processes HTTP responses and updates caches
//! 5. Scene Resolution: `update_loadable_and_keep_alive_scenes()` determines which scenes should be loaded
//! 6. Consumption: GDScript reads `get_desired_scenes()` and loads/unloads accordingly

use dcl_core::{realm::EntityUrn, Core};
use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};

use godot::prelude::*;

use crate::{
    godot_classes::dcl_global::DclGlobal,
    http_request::{
        http_queue_requester::HttpQueueRequester,
        request_response::{HttpError, HttpResponse, RequestOption, ResponseEnum, ResponseType},
    },
};

use super::{
    dcl_scene_entity_definition::DclSceneEntityDefinition,
    parcel::*,
    scene_definition::{EntityBase, SceneEntityDefinition},
};

/// A failed pointer or entity request is never made again, so its scenes would never load: a
/// dropped connection or a 5xx gets two more tries.
const REQUEST_ATTEMPTS: u32 = 3;

async fn request_with_retries(
    http_requester: &HttpQueueRequester,
    request_option: RequestOption,
) -> Result<HttpResponse, HttpError> {
    let mut attempt = 1;
    loop {
        let result = http_requester.request(request_option.clone(), 0).await;
        let retryable = match &result {
            Err(_) => true,
            Ok(response) => response.status_code.is_server_error(),
        };
        if !retryable || attempt >= REQUEST_ATTEMPTS {
            return result;
        }
        tracing::warn!(
            "Retrying {} (attempt {} of {REQUEST_ATTEMPTS})",
            request_option.url,
            attempt + 1
        );
        tokio::time::sleep(Duration::from_millis(500 * u64::from(attempt))).await;
        attempt += 1;
    }
}

#[derive(Debug, GodotClass)]
#[class(base=Node)]
pub struct SceneEntityCoordinator {
    parcel_radius_calculator: ParcelRadiusCalculator,

    // Position tracking
    current_position: Coord,

    // Mode configuration
    should_load_city_scenes: bool,

    // City mode: coordinate-based scene loading
    requested_city_pointers: HashMap<u32, HashSet<Coord>>,
    cache_city_pointers: HashMap<Coord, String>,

    // Floating islands mode: fixed scene loading
    fixed_desired_entities: HashSet<String>,
    // A world: the fixed scenes load by position, mapped in `cache_city_pointers` from its
    // listing before their definitions are fetched.
    fixed_scenes_by_position: bool,
    // Entity hash -> its EntityBase for every fixed/global scene, so it can be re-fetched on
    // reload (fixed and global scenes are not re-discovered by position, unlike city-mode).
    reloadable_entity_bases: HashMap<String, EntityBase>,
    global_desired_entities: Vec<EntityBase>,

    // Scene data storage (shared by both modes)
    requested_entity: HashMap<u32, EntityBase>,
    // Requests that failed, asked again when the network comes back.
    failed_entities: Vec<EntityBase>,
    failed_pointers: HashSet<Coord>,
    cache_scene_data: HashMap<String, Arc<SceneEntityDefinition>>,

    // Realm endpoints
    entities_active_url: String,
    content_url: String,

    // Output state
    version: u32,
    dirty_loadable_scenes: bool,
    loadable_scenes: HashSet<String>,
    keep_alive_scenes: HashSet<String>,
    empty_parcels: HashSet<String>,

    // Async communication
    receiver: tokio::sync::mpsc::Receiver<Result<HttpResponse, HttpError>>,
    sender: tokio::sync::mpsc::Sender<Result<HttpResponse, HttpError>>,

    http_requester: Option<Arc<HttpQueueRequester>>,
    runtime: Option<tokio::runtime::Handle>,
}

impl SceneEntityCoordinator {
    const REQUEST_TYPE_SCENE_DATA: u32 = 1;
    const REQUEST_TYPE_SCENE_POINTERS: u32 = 2;

    pub fn new(
        entities_active_url: String,
        content_url: String,
        should_load_city_scenes: bool,
        runtime: Option<tokio::runtime::Handle>,
        http_requester: Option<Arc<HttpQueueRequester>>,
    ) -> Self {
        let (sender, receiver) = tokio::sync::mpsc::channel(100);
        let mut _self = SceneEntityCoordinator {
            parcel_radius_calculator: ParcelRadiusCalculator::new(3),

            current_position: Coord(-1000, -1000),
            should_load_city_scenes,
            requested_city_pointers: Default::default(),
            cache_city_pointers: Default::default(),

            global_desired_entities: Default::default(),
            fixed_desired_entities: Default::default(),
            fixed_scenes_by_position: false,
            reloadable_entity_bases: Default::default(),
            requested_entity: Default::default(),
            failed_entities: Default::default(),
            failed_pointers: Default::default(),
            cache_scene_data: Default::default(),
            entities_active_url: Default::default(),
            content_url: Default::default(),

            version: Default::default(),
            dirty_loadable_scenes: Default::default(),
            loadable_scenes: Default::default(),
            keep_alive_scenes: Default::default(),
            empty_parcels: Default::default(),

            receiver,
            sender,

            http_requester,
            runtime,
        };

        _self._config(entities_active_url, content_url, should_load_city_scenes);
        _self
    }

    /// Configures the coordinator for a new realm.
    ///
    /// Clears all caches and sets up endpoints. Called when switching realms.
    ///
    /// # Arguments
    /// * `entities_active_url` - Endpoint for coordinate-based scene queries
    /// * `content_url` - Base URL for scene content
    /// * `should_load_city_scenes` - true for city mode, false for floating islands
    pub fn _config(
        &mut self,
        entities_active_url: String,
        content_url: String,
        should_load_city_scenes: bool,
    ) {
        tracing::debug!(
            "Configuring realm: entities_url={} | content_url={} | city_mode={}",
            entities_active_url,
            content_url,
            should_load_city_scenes
        );

        self.entities_active_url = entities_active_url;
        self.content_url = content_url;
        self.current_position = Coord(-1000, -1000);
        self.should_load_city_scenes = should_load_city_scenes;
        self.global_desired_entities.clear();
        self.fixed_desired_entities.clear();
        self.fixed_scenes_by_position = false;
        self.reloadable_entity_bases.clear();
        self.cache_city_pointers.clear();
        self.cache_scene_data.clear();
        self.requested_city_pointers.clear();
        self.requested_entity.clear();
        self.failed_entities.clear();
        self.failed_pointers.clear();
        self.dirty_loadable_scenes = true;
    }

    fn do_request(&mut self, request_option: RequestOption) {
        if self.http_requester.is_none() {
            self.http_requester = Some(Arc::new(HttpQueueRequester::new(10, None)));
        }

        let sender = self.sender.clone();
        let http_requester = self.http_requester.clone().unwrap();

        if let Some(rt) = self.runtime.as_ref() {
            rt.spawn(async move {
                let result = request_with_retries(&http_requester, request_option).await;
                if let Err(error) = sender.send(result).await {
                    tracing::error!("Error sending the result: {:?}", error);
                }
            });
        } else {
            std::thread::spawn(move || {
                let runtime = tokio::runtime::Runtime::new();
                if runtime.is_err() {
                    panic!("Failed to create runtime {:?}", runtime.err());
                }
                let runtime = runtime.unwrap();

                runtime.block_on(async move {
                    let result = request_with_retries(&http_requester, request_option).await;
                    let _ = sender.try_send(result);
                });
            });
        }
    }

    fn request_pointers(&mut self, set_request_pointers: HashSet<Coord>) {
        // Request the new pointers
        if !set_request_pointers.is_empty() {
            tracing::debug!(
                "Requesting {} pointers from entities/active",
                set_request_pointers.len()
            );
            let request_pointers_body = set_request_pointers
                .iter()
                .map(|coord| format!("\"{coord}\""))
                .collect::<Vec<_>>()
                .join(",");

            let request_body: String = format!("{{\"pointers\":[{request_pointers_body}]}}");
            let headers = HashMap::from([("Content-Type".into(), "application/json".into())]);

            let request = RequestOption::new(
                Self::REQUEST_TYPE_SCENE_POINTERS,
                self.entities_active_url.to_string(),
                http::Method::POST,
                ResponseType::AsJson,
                Some(request_body.as_bytes().to_vec()),
                Some(headers),
                None,
            );
            self.requested_city_pointers
                .insert(request.id, set_request_pointers);
            self.do_request(request);
        }
    }

    /// Processes scene entity data from fixed entity requests.
    ///
    /// Called when scene data arrives for entities requested via:
    /// - `_set_fixed_desired_entities_urns()` (realm config scenes)
    /// - `_set_fixed_desired_entities_global_urns()` (portable experiences)
    ///
    /// Stores the scene definition in cache_scene_data.
    /// For non-global scenes, also populates cache_city_pointers with coordinate mappings.
    fn handle_scene_data(&mut self, id: u32, json: serde_json::Value) {
        let entity_base = if let Some(entity_base) = self.requested_entity.remove(&id) {
            entity_base
        } else {
            tracing::warn!("Received scene data for unknown request id: {}", id);
            return;
        };

        // Dropped while it downloaded. A global scene is no longer known as one here, so it would
        // take the parcel of its definition from the scene that is there.
        if !self.reloadable_entity_bases.contains_key(&entity_base.hash) {
            return;
        }

        let is_global_scene = self.global_desired_entities.contains(&entity_base);

        let entity_definition_json = match SceneEntityDefinition::from_json_ex(
            Some(entity_base.hash.clone()),
            entity_base.base_url.clone(),
            is_global_scene,
            json,
        ) {
            Ok(entity_definition) => entity_definition,
            Err(err) => {
                tracing::error!(
                    "Error parsing scene data from entity {:?}: {:?}",
                    entity_base,
                    err
                );
                return;
            }
        };

        if !is_global_scene {
            let entity_id = entity_definition_json.id.as_str();
            for pointer in entity_definition_json.scene_meta_scene.scene.parcels.iter() {
                let coord = Coord::from(pointer);
                self.cache_city_pointers
                    .insert(coord, entity_id.to_string());
            }
        }

        tracing::debug!(
            "Cached scene data for: {} (is_global={})",
            entity_base.hash,
            is_global_scene
        );
        self.cache_scene_data
            .insert(entity_base.hash, Arc::new(entity_definition_json));
    }

    /// Processes scene entity data from coordinate-based requests (city mode).
    ///
    /// Called when the entities/active endpoint returns scene data for coordinate queries.
    /// Maps coordinates to entity IDs and caches scene definitions.
    /// Coordinates without scenes are marked with empty string in cache_city_pointers.
    fn handle_entity_pointers(&mut self, request_id: u32, mut json: serde_json::Value) {
        let mut remaining_pointers =
            if let Some(remaining_pointers) = self.requested_city_pointers.remove(&request_id) {
                remaining_pointers
            } else {
                tracing::warn!(
                    "Received entity pointers for unknown request_id: {}",
                    request_id
                );
                return;
            };

        let Some(entity_pointers) = json.as_array_mut() else {
            tracing::warn!("Entity pointers response is not an array");
            return;
        };

        // Add the scene data to the cache
        for entity_pointer in entity_pointers.iter_mut() {
            let base_url = format!("{}contents/", self.content_url);

            let entity_definition_json = match SceneEntityDefinition::from_json_ex(
                None,
                base_url,
                false,
                entity_pointer.take(),
            ) {
                Ok(entity_definition) => entity_definition,
                Err(err) => {
                    tracing::debug!("Error handling pointer from entity {:?}", err);
                    continue;
                }
            };

            for pointer in entity_definition_json
                .entity_definition_json
                .pointers
                .iter()
            {
                let coord = Coord::from(pointer);

                remaining_pointers.remove(&coord);
                self.cache_city_pointers
                    .insert(coord, entity_definition_json.id.clone());
            }

            self.cache_scene_data.insert(
                entity_definition_json.id.clone(),
                Arc::new(entity_definition_json),
            );
        }

        for pointer in remaining_pointers.into_iter() {
            self.cache_city_pointers.insert(pointer, "".to_string());
        }
    }

    fn handle_response(&mut self, response: HttpResponse) {
        match response.response_data {
            Ok(response_data) => match response_data {
                ResponseEnum::Json(json) => {
                    if json.is_err() {
                        self.cleanup_request_id(response.request_option.id);
                        tracing::warn!("Error parsing the JSON {json:?}");
                        return;
                    }

                    match response.request_option.reference_id {
                        Self::REQUEST_TYPE_SCENE_DATA => {
                            self.handle_scene_data(response.request_option.id, json.unwrap());
                        }
                        Self::REQUEST_TYPE_SCENE_POINTERS => {
                            self.handle_entity_pointers(response.request_option.id, json.unwrap());
                        }
                        _ => {
                            tracing::warn!("Invalid type of request ID while handling a request");
                        }
                    }
                }
                _ => {
                    self.cleanup_request_id(response.request_option.id);
                    tracing::warn!("Invalid type of request while handling a request");
                }
            },
            Err(err) => {
                self.cleanup_request_id(response.request_option.id);
                tracing::warn!("Error while handling a request: {err:?}");
            }
        }
    }

    fn cleanup_request_id(&mut self, request_id: u32) {
        self.requested_city_pointers.remove(&request_id);
        self.requested_entity.remove(&request_id);
    }

    /// A request that gave up is no longer in flight, or the coordinator would stay busy for
    /// good. What it asked for is kept for `retry_failed_requests`.
    fn request_failed(&mut self, request_id: u32) {
        if let Some(entity_base) = self.requested_entity.get(&request_id) {
            if !self.failed_entities.contains(entity_base) {
                self.failed_entities.push(entity_base.clone());
            }
        }
        if let Some(pointers) = self.requested_city_pointers.get(&request_id) {
            self.failed_pointers.extend(pointers);
        }
        self.cleanup_request_id(request_id);
        self.dirty_loadable_scenes = true;
    }

    /// The network came back: asks again for what failed to arrive meanwhile.
    pub fn retry_failed_requests(&mut self) {
        if self.entities_active_url.is_empty() {
            return;
        }
        for entity_base in std::mem::take(&mut self.failed_entities) {
            self.request_scene_data(entity_base);
        }
        let mut pointers = std::mem::take(&mut self.failed_pointers);
        pointers.retain(|coord| {
            !self.cache_city_pointers.contains_key(coord)
                && !self
                    .requested_city_pointers
                    .values()
                    .any(|asked| asked.contains(coord))
        });
        self.request_pointers(pointers);
    }

    /// Determines which scenes should be loaded based on current mode and position.
    ///
    /// This is the core logic that decides what scenes to load. It's called whenever:
    /// - HTTP responses complete and update caches
    /// - Position changes
    /// - Fixed entities are configured
    ///
    /// # Floating Islands Mode
    /// Loads scenes that are explicitly configured or at current coordinate:
    /// 1. Scene at current coordinate (if any)
    /// 2. All fixed desired entities (from realm config)
    /// 3. All global scenes (portable experiences)
    ///
    /// # City Mode and Worlds
    /// Loads scenes dynamically based on player position:
    /// 1. Inner parcels: scenes within radius (loadable_scenes)
    /// 2. Outer parcels: scenes in outer ring (keep_alive_scenes)
    /// 3. Global scenes: always loaded
    fn update_loadable_and_keep_alive_scenes(&mut self) {
        self.version += 1;
        self.loadable_scenes.clear();
        self.keep_alive_scenes.clear();
        self.empty_parcels.clear();

        if !self.should_load_city_scenes && !self.fixed_scenes_by_position {
            let current_coord = self.current_position;

            if let Some(entity_id) = self.cache_city_pointers.get(&current_coord) {
                if !entity_id.is_empty() {
                    self.loadable_scenes.insert(entity_id.clone());
                }
            }

            for entity_hash in self.fixed_desired_entities.iter() {
                if self.cache_scene_data.contains_key(entity_hash) {
                    // Fixed entities from scenesUrn are explicitly configured for this realm
                    // and should always be loadable regardless of distance from player
                    self.loadable_scenes.insert(entity_hash.clone());
                } else {
                    tracing::debug!(
                        "Fixed entity {} not in cache yet (still loading?)",
                        entity_hash
                    );
                }
            }

            for entity_base in self.global_desired_entities.iter() {
                if self.cache_scene_data.contains_key(&entity_base.hash) {
                    self.loadable_scenes.insert(entity_base.hash.clone());
                }
            }

            return;
        }
        let unexisting_taken_as_empty: bool = !self.should_load_city_scenes
            && self.requested_city_pointers.is_empty()
            && self.requested_entity.is_empty();

        // Check what are the new scenes to load that are not in the cache
        for coord in self.parcel_radius_calculator.get_inner_parcels() {
            let coord = coord.plus(&self.current_position);

            if let Some(entity_id) = self.cache_city_pointers.get(&coord) {
                if entity_id.is_empty() {
                    self.empty_parcels.insert(coord.to_string());
                } else if self.cache_scene_data.contains_key(entity_id) {
                    // A world maps its scenes before their definitions arrive.
                    self.loadable_scenes.insert(entity_id.clone());
                }
            } else if unexisting_taken_as_empty {
                self.empty_parcels.insert(coord.to_string());
            }
        }

        for coord in self.parcel_radius_calculator.get_outer_parcels() {
            let coord = coord.plus(&self.current_position);

            if let Some(entity_id) = self.cache_city_pointers.get(&coord) {
                if entity_id.is_empty() {
                    continue;
                }
                if self.loadable_scenes.contains(entity_id) {
                    continue;
                }
                self.keep_alive_scenes.insert(entity_id.clone());
            }
        }

        for entity_base in self.global_desired_entities.iter() {
            if self.cache_scene_data.contains_key(&entity_base.hash) {
                self.loadable_scenes.insert(entity_base.hash.clone());
            }
        }
    }

    /// Configures fixed scenes that should always be loaded (floating islands mode).
    ///
    /// Used for custom realms that specify specific scenes via `scenesUrn` configuration.
    /// These scenes remain loaded regardless of player position.
    ///
    /// This method:
    /// 1. Clears previous fixed entities
    /// 2. Parses each URN to extract the entity hash
    /// 3. Stores hashes in fixed_desired_entities for later loading
    /// 4. Requests scene data from content server if not cached
    ///
    /// # Arguments
    /// * `entities` - List of scene URNs (format: urn:decentraland:entity:{hash}?baseUrl=...)
    pub fn _set_fixed_desired_entities_urns(&mut self, entities: Vec<String>) {
        if self.content_url.is_empty() {
            tracing::warn!("content_url is empty, cannot set fixed entities");
            return;
        }

        self.dirty_loadable_scenes = true;
        self.fixed_desired_entities.clear();
        // reloadable_entity_bases is only cleared on realm change (_config): clearing it here
        // would wipe the global-scene entries set by _set_fixed_desired_entities_global_urns.

        for urn_str in entities.iter() {
            let Some(entity_base) = EntityBase::from_urn(urn_str, &self.content_url) else {
                tracing::warn!("Failed to parse URN: {}", urn_str);
                continue;
            };

            self.fixed_desired_entities.insert(entity_base.hash.clone());
            // Remember how to re-fetch this scene (used by reload_scene_data).
            self.reloadable_entity_bases
                .insert(entity_base.hash.clone(), entity_base.clone());
            if self.cache_scene_data.contains_key(&entity_base.hash) {
                continue;
            }

            self.request_scene_data(entity_base);
        }
        self.prune_reloadable_entity_bases();
    }

    /// A world's scenes, placed by the parcels its listing gives them. They load like Genesis
    /// City scenes, by the player's position, and only the definitions of the scenes around the
    /// player are fetched.
    pub fn set_world_scenes(&mut self, scenes: &[EntityUrn]) {
        self.dirty_loadable_scenes = true;
        self.fixed_scenes_by_position = true;
        self.fixed_desired_entities.clear();

        for scene in scenes {
            let hash = scene.entity_id.clone();
            if scene.parcels.is_empty() {
                tracing::warn!("[REALM] world scene {hash} has no parcels, so it never loads");
            }
            for parcel in &scene.parcels {
                self.cache_city_pointers
                    .insert(Coord::from(parcel), hash.clone());
            }
            self.fixed_desired_entities.insert(hash.clone());
            self.reloadable_entity_bases.insert(
                hash.clone(),
                EntityBase {
                    hash,
                    base_url: scene.base_url.clone(),
                },
            );
        }
        self.prune_reloadable_entity_bases();
    }

    /// The world scenes on the inner parcels whose definitions are neither cached nor on their
    /// way.
    fn world_scenes_to_fetch(&self) -> Vec<EntityBase> {
        let mut missing: Vec<EntityBase> = Vec::new();
        for coord in self.parcel_radius_calculator.get_inner_parcels() {
            let coord = coord.plus(&self.current_position);
            let Some(hash) = self.cache_city_pointers.get(&coord) else {
                continue;
            };
            let known = self.cache_scene_data.contains_key(hash)
                || missing.iter().any(|base| &base.hash == hash)
                || self
                    .requested_entity
                    .values()
                    .any(|base| &base.hash == hash);
            if known {
                continue;
            }
            if let Some(base) = self.reloadable_entity_bases.get(hash) {
                missing.push(base.clone());
            }
        }
        missing
    }

    /// Drop reloadable bases for scenes no longer desired (fixed or global), so the map doesn't
    /// grow across scene-set updates within a realm. Runs only on a desired-set change.
    fn prune_reloadable_entity_bases(&mut self) {
        let desired: HashSet<String> = self
            .fixed_desired_entities
            .iter()
            .cloned()
            .chain(self.global_desired_entities.iter().map(|e| e.hash.clone()))
            .collect();
        self.reloadable_entity_bases
            .retain(|hash, _| desired.contains(hash));
    }

    /// Fire a scene-data (entity definition) request and track it for the response handler.
    fn request_scene_data(&mut self, entity_base: EntityBase) {
        let url = format!("{}{}", entity_base.base_url, entity_base.hash);
        let request = RequestOption::new(
            Self::REQUEST_TYPE_SCENE_DATA,
            url,
            http::Method::GET,
            ResponseType::AsJson,
            None,
            None,
            None,
        );

        self.requested_entity.insert(request.id, entity_base);
        self.do_request(request);
    }

    pub fn _set_fixed_desired_entities_global_urns(&mut self, entities: Vec<String>) {
        if self.content_url.is_empty() {
            return;
        }

        self.dirty_loadable_scenes = true;
        self.global_desired_entities.clear();

        for urn_str in entities.iter() {
            let Some(entity_base) = EntityBase::from_urn(urn_str, &self.content_url) else {
                continue;
            };
            // Remember how to re-fetch this scene (used by reload_scene_data).
            self.reloadable_entity_bases
                .insert(entity_base.hash.clone(), entity_base.clone());
            if self.cache_scene_data.contains_key(urn_str) {
                self.global_desired_entities.push(entity_base);
                continue;
            }

            let url = format!("{}{}", entity_base.base_url, entity_base.hash);
            let request = RequestOption::new(
                Self::REQUEST_TYPE_SCENE_DATA,
                url,
                http::Method::GET,
                ResponseType::AsJson,
                None,
                None,
                None,
            );

            self.global_desired_entities.push(entity_base.clone());
            self.requested_entity.insert(request.id, entity_base);
            self.do_request(request);
        }
        self.prune_reloadable_entity_bases();
    }

    /// Updates the player's current position and requests scenes if needed.
    ///
    /// # City Mode
    /// Requests scenes for all coordinates within the parcel radius that aren't cached.
    ///
    /// # Floating Islands Mode
    /// - If fixed entities are configured: No coordinate requests (scenes already specified)
    /// - If no fixed entities: Requests scene at current coordinate (fallback for genesis city teleports)
    pub fn update_position(&mut self, x: i16, z: i16) {
        if self.entities_active_url.is_empty() {
            tracing::warn!("entities_active_url is empty, cannot update position");
            return;
        }

        self.dirty_loadable_scenes = true;
        self.current_position = Coord(x, z);

        if self.should_load_city_scenes {
            let inner_parcels = self.parcel_radius_calculator.get_inner_parcels();
            let mut request_pointers = HashSet::with_capacity(inner_parcels.capacity());
            // Check what are the new scenes to load that are not in the cache
            for coord in inner_parcels {
                let coord = coord.plus(&self.current_position);

                // If I already have the scene data, continue
                if self.cache_city_pointers.contains_key(&coord) {
                    continue;
                }

                request_pointers.insert(coord);
            }

            // Request the new pointers
            self.request_pointers(request_pointers);
        } else if self.fixed_scenes_by_position {
            for entity_base in self.world_scenes_to_fetch() {
                self.request_scene_data(entity_base);
            }
        } else if self.fixed_desired_entities.is_empty()
            && !self
                .cache_city_pointers
                .contains_key(&self.current_position)
        {
            let mut request_pointers = HashSet::with_capacity(1);
            request_pointers.insert(self.current_position);
            self.request_pointers(request_pointers);
        }
    }

    pub fn _update(&mut self) {
        while let Ok(response) = self.receiver.try_recv() {
            match response {
                Ok(response) => {
                    if response.status_code.as_u16() >= 200 && response.status_code.as_u16() < 300 {
                        self.handle_response(response);
                        self.dirty_loadable_scenes = true;
                    } else {
                        self.request_failed(response.request_option.id);
                        tracing::error!(
                            "Bad status code while doing a request: {:?}",
                            response.status_code
                        );
                    }
                }
                Err(err) => {
                    tracing::error!("Error while doing a request: {err:?}");
                    self.request_failed(err.id);
                }
            }
        }

        if self.dirty_loadable_scenes {
            self.dirty_loadable_scenes = false;
            self.update_loadable_and_keep_alive_scenes();
        }
    }

    pub fn get_loadable_scenes(&self) -> &HashSet<String> {
        &self.loadable_scenes
    }

    pub fn get_keep_alive_scenes(&self) -> &HashSet<String> {
        &self.keep_alive_scenes
    }

    pub fn get_empty_parcels(&self) -> &HashSet<String> {
        &self.empty_parcels
    }

    /// No scene holds the player's parcel, so nothing will load there: the realm answered so, or
    /// a world's listing has no scene on it.
    pub fn is_on_empty_parcel(&self) -> bool {
        match self.cache_city_pointers.get(&self.current_position) {
            Some(hash) => hash.is_empty(),
            None => self.fixed_scenes_by_position,
        }
    }

    pub fn _get_version(&self) -> u32 {
        self.version
    }

    /// How many scenes the realm names: a world's whole listing, even while one scene loads.
    pub fn fixed_scene_count(&self) -> usize {
        self.fixed_desired_entities.len()
    }

    #[allow(dead_code)]
    pub fn pending_response(&self) -> bool {
        !(self.requested_city_pointers.is_empty() && self.requested_entity.is_empty())
    }
}

#[godot_api]
impl SceneEntityCoordinator {
    #[func]
    pub fn config(
        &mut self,
        entities_active_url: GString,
        content_url: GString,
        should_load_city_scenes: bool,
    ) {
        self._config(
            entities_active_url.to_string(),
            content_url.to_string(),
            should_load_city_scenes,
        );
    }

    #[func]
    pub fn get_desired_scenes(&self) -> VarDictionary {
        let mut dict = VarDictionary::new();
        let mut loadable_scenes = VarArray::new();
        let mut keep_alive_scenes = VarArray::new();
        let mut empty_parcels = VarArray::new();

        for loadable_scene in self.get_loadable_scenes().iter() {
            loadable_scenes.push(&Variant::from(loadable_scene.as_str()));
        }

        for keep_alive_scene in self.get_keep_alive_scenes().iter() {
            keep_alive_scenes.push(&Variant::from(keep_alive_scene.as_str()));
        }

        for empty_parcel in self.get_empty_parcels().iter() {
            empty_parcels.push(&Variant::from(empty_parcel.as_str()));
        }

        dict.set(&GString::from("loadable_scenes"), &loadable_scenes);
        dict.set(&GString::from("keep_alive_scenes"), &keep_alive_scenes);
        dict.set(&GString::from("empty_parcels"), &empty_parcels);

        dict
    }

    #[func]
    pub fn get_version(&self) -> u32 {
        self.version
    }

    #[func]
    pub fn set_scene_radius(&mut self, new_value: i16) {
        self.parcel_radius_calculator = ParcelRadiusCalculator::new(new_value);

        // This triggers the update of the loadable scenes
        self.update_position(self.current_position.0, self.current_position.1);
    }

    #[func]
    pub fn set_fixed_desired_entities_urns(&mut self, entities: VarArray) {
        let entities = entities
            .iter_shared()
            .map(|entity| entity.to_string())
            .collect::<Vec<_>>();
        self._set_fixed_desired_entities_urns(entities);
    }

    #[func]
    pub fn set_fixed_desired_entities_global_urns(&mut self, entities: VarArray) {
        let entities = entities
            .iter_shared()
            .map(|entity| entity.to_string())
            .collect::<Vec<_>>();
        self._set_fixed_desired_entities_global_urns(entities);
    }

    #[func]
    pub fn set_current_position(&mut self, x: i16, z: i16) {
        self.update_position(x, z);
    }

    #[func]
    pub fn get_scene_definition(&self, entity_id: GString) -> Option<Gd<DclSceneEntityDefinition>> {
        self.cache_scene_data
            .get(&entity_id.to_string())
            .map(DclSceneEntityDefinition::from_ref)
    }

    #[func]
    pub fn update(&mut self) {
        self._update();
    }

    #[func]
    pub fn get_scene_entity_id(&self, coord: Vector2i) -> GString {
        let coord = Coord(coord.x as i16, coord.y as i16);
        if let Some(entity_id) = self.cache_city_pointers.get(&coord) {
            GString::from(entity_id)
        } else {
            GString::from("")
        }
    }

    #[func]
    pub fn reload_scene_data(&mut self, scene_id: GString) {
        let scene_id = scene_id.to_string();
        let mut coord_to_clean = Vec::new();
        for (key, value) in self.cache_city_pointers.iter() {
            if value.eq(&scene_id) {
                coord_to_clean.push(*key);
            }
        }

        for coord in coord_to_clean.iter() {
            self.cache_city_pointers.remove(coord);
        }

        self.cache_scene_data.remove(&scene_id);

        // Fixed scenes (Worlds / floating islands) are not re-discovered by position, so
        // re-issue their entity fetch directly. City-mode scenes fall back to position
        // re-discovery, which re-requests the pointers for the current parcel.
        if let Some(entity_base) = self.reloadable_entity_bases.get(&scene_id).cloned() {
            self.dirty_loadable_scenes = true;
            self.request_scene_data(entity_base);
        } else {
            self.update_position(self.current_position.0, self.current_position.1);
        }
    }

    #[func]
    pub fn is_busy(&self) -> bool {
        !(self.requested_city_pointers.is_empty() && self.requested_entity.is_empty())
    }
}

#[godot_api]
impl INode for SceneEntityCoordinator {
    fn init(_base: Base<Node>) -> Self {
        let runtime = Core::try_handle();
        if let Some(global) = DclGlobal::try_singleton() {
            let http_requester_gd = global.bind().get_http_requester();
            let http_requester = http_requester_gd.bind().get_http_queue_requester();
            SceneEntityCoordinator::new("".into(), "".into(), false, runtime, Some(http_requester))
        } else {
            SceneEntityCoordinator::new("".into(), "".into(), false, None, None)
        }
    }
}

#[cfg(test)]
mod world_tests {
    use super::*;

    const CONTENT: &str = "https://worlds.example.com/contents/";

    fn scene(id: &str, parcels: &[&str]) -> EntityUrn {
        EntityUrn {
            urn: format!("urn:decentraland:entity:{id}"),
            entity_id: id.to_string(),
            base_url: CONTENT.to_string(),
            parcels: parcels.iter().map(|parcel| parcel.to_string()).collect(),
        }
    }

    /// Radius 0 is the floating islands' (one scene); the dynamic mode streams with 5.
    fn coordinator(radius: i16) -> SceneEntityCoordinator {
        let mut coordinator = SceneEntityCoordinator::new(
            format!("{CONTENT}entities/active"),
            CONTENT.to_string(),
            false,
            None,
            None,
        );
        coordinator.parcel_radius_calculator = ParcelRadiusCalculator::new(radius);
        coordinator
    }

    fn world(radius: i16, scenes: &[EntityUrn]) -> SceneEntityCoordinator {
        let mut coordinator = coordinator(radius);
        coordinator.set_world_scenes(scenes);
        coordinator
    }

    /// The ids `update_position` would fetch at `(x, y)`, sorted.
    fn to_fetch_at(coordinator: &mut SceneEntityCoordinator, x: i16, y: i16) -> Vec<String> {
        coordinator.current_position = Coord(x, y);
        let mut ids: Vec<String> = coordinator
            .world_scenes_to_fetch()
            .into_iter()
            .map(|base| base.hash)
            .collect();
        ids.sort();
        ids
    }

    /// What a definition response leaves in the cache.
    fn arrive(coordinator: &mut SceneEntityCoordinator, id: &str) {
        coordinator
            .cache_scene_data
            .insert(id.to_string(), Arc::new(SceneEntityDefinition::default()));
    }

    fn sorted(ids: &HashSet<String>) -> Vec<&str> {
        let mut ids: Vec<&str> = ids.iter().map(String::as_str).collect();
        ids.sort();
        ids
    }

    fn nicoe_like() -> Vec<EntityUrn> {
        vec![
            scene("plaza", &["0,0", "1,0", "0,1", "1,1"]),
            scene("video", &["0,-1"]),
            scene("stage", &["-20,0", "-21,0"]),
        ]
    }

    #[test]
    fn a_world_maps_every_listed_parcel_and_fetches_nothing_up_front() {
        let coordinator = world(0, &nicoe_like());
        assert_eq!(coordinator.cache_city_pointers.len(), 7);
        assert_eq!(coordinator.cache_city_pointers[&Coord(1, 1)], "plaza");
        assert_eq!(coordinator.cache_city_pointers[&Coord(-21, 0)], "stage");
        assert!(coordinator.requested_entity.is_empty());
        assert!(coordinator.cache_scene_data.is_empty());
        assert_eq!(coordinator.fixed_scene_count(), 3);
    }

    #[test]
    fn only_the_scene_under_the_player_is_fetched_and_loaded() {
        let mut coordinator = world(0, &nicoe_like());
        assert_eq!(to_fetch_at(&mut coordinator, 1, 1), ["plaza"]);

        // Mapped but not fetched yet: nothing to load.
        coordinator.update_loadable_and_keep_alive_scenes();
        assert!(coordinator.get_loadable_scenes().is_empty());

        arrive(&mut coordinator, "plaza");
        coordinator.update_loadable_and_keep_alive_scenes();
        assert_eq!(sorted(coordinator.get_loadable_scenes()), ["plaza"]);
    }

    #[test]
    fn a_scene_already_on_its_way_is_not_requested_again() {
        let mut coordinator = world(0, &nicoe_like());
        let plaza = coordinator.reloadable_entity_bases["plaza"].clone();
        coordinator.requested_entity.insert(7, plaza);
        assert!(to_fetch_at(&mut coordinator, 0, 0).is_empty());
    }

    #[test]
    fn teleporting_to_another_scene_swaps_the_loaded_one() {
        let mut coordinator = world(0, &nicoe_like());
        arrive(&mut coordinator, "plaza");
        coordinator.current_position = Coord(0, 0);
        coordinator.update_loadable_and_keep_alive_scenes();
        assert_eq!(sorted(coordinator.get_loadable_scenes()), ["plaza"]);

        assert_eq!(to_fetch_at(&mut coordinator, -20, 0), ["stage"]);
        arrive(&mut coordinator, "stage");
        coordinator.update_loadable_and_keep_alive_scenes();
        assert_eq!(sorted(coordinator.get_loadable_scenes()), ["stage"]);
        assert!(!coordinator.get_keep_alive_scenes().contains("plaza"));
    }

    #[test]
    fn the_dynamic_mode_streams_a_world_with_the_city_radius() {
        let mut coordinator = world(5, &nicoe_like());
        assert_eq!(to_fetch_at(&mut coordinator, 0, 0), ["plaza", "video"]);
        arrive(&mut coordinator, "plaza");
        arrive(&mut coordinator, "video");
        coordinator.update_loadable_and_keep_alive_scenes();
        assert_eq!(
            sorted(coordinator.get_loadable_scenes()),
            ["plaza", "video"]
        );
    }

    #[test]
    fn a_single_scene_world_loads_its_scene_from_any_of_its_parcels() {
        let parcels: Vec<String> = (0..100)
            .flat_map(|x| (0..100).map(move |y| format!("{x},{y}")))
            .collect();
        let parcels: Vec<&str> = parcels.iter().map(String::as_str).collect();
        let mut coordinator = world(0, &[scene("racing", &parcels)]);
        assert_eq!(coordinator.cache_city_pointers.len(), 10_000);
        assert_eq!(to_fetch_at(&mut coordinator, 57, 33), ["racing"]);
        arrive(&mut coordinator, "racing");
        coordinator.update_loadable_and_keep_alive_scenes();
        assert_eq!(sorted(coordinator.get_loadable_scenes()), ["racing"]);
    }

    #[test]
    fn an_empty_parcel_inside_a_world_loads_nothing_and_asks_for_nothing() {
        let mut coordinator = world(0, &nicoe_like());
        assert!(to_fetch_at(&mut coordinator, 10, 10).is_empty());
        coordinator.update_loadable_and_keep_alive_scenes();
        assert!(coordinator.get_loadable_scenes().is_empty());
        assert!(coordinator.get_empty_parcels().contains("10,10"));
        assert!(coordinator.requested_city_pointers.is_empty());
        assert!(coordinator.is_on_empty_parcel());

        coordinator.current_position = Coord(1, 1);
        assert!(!coordinator.is_on_empty_parcel());
    }

    #[test]
    fn global_scenes_still_load_in_a_world() {
        let mut coordinator = world(0, &nicoe_like());
        coordinator.global_desired_entities.push(EntityBase {
            hash: "portable".into(),
            base_url: CONTENT.into(),
        });
        arrive(&mut coordinator, "portable");
        coordinator.current_position = Coord(10, 10);
        coordinator.update_loadable_and_keep_alive_scenes();
        assert_eq!(sorted(coordinator.get_loadable_scenes()), ["portable"]);
    }

    #[test]
    fn fixed_scenes_of_other_realms_still_all_load() {
        let mut coordinator = coordinator(0);
        for id in ["preview-a", "preview-b"] {
            coordinator.fixed_desired_entities.insert(id.to_string());
            arrive(&mut coordinator, id);
        }
        coordinator.current_position = Coord(40, 40);
        coordinator.update_loadable_and_keep_alive_scenes();
        assert_eq!(
            sorted(coordinator.get_loadable_scenes()),
            ["preview-a", "preview-b"]
        );
    }

    #[test]
    fn a_new_realm_forgets_the_world() {
        let mut coordinator = world(0, &nicoe_like());
        coordinator._config(String::new(), CONTENT.to_string(), false);
        assert!(!coordinator.fixed_scenes_by_position);
        assert!(coordinator.cache_city_pointers.is_empty());
    }
}

#[cfg(test)]
mod late_response_tests {
    use super::*;

    const GLOBAL: &str = "urn:decentraland:entity:global?=&baseUrl=http://localhost/";

    /// A coordinator with a scene on 0,0 and the global scene's definition, also for 0,0, on its
    /// way as request 1.
    fn waiting_for_global() -> SceneEntityCoordinator {
        let url = "http://localhost/".to_string();
        let mut coordinator =
            SceneEntityCoordinator::new(url.clone(), url.clone(), true, None, None);
        coordinator
            .cache_city_pointers
            .insert(Coord(0, 0), "plaza".to_string());
        let global = EntityBase::from_urn(GLOBAL, &url).unwrap();
        coordinator
            .reloadable_entity_bases
            .insert(global.hash.clone(), global.clone());
        coordinator.global_desired_entities.push(global.clone());
        coordinator.requested_entity.insert(1, global);
        coordinator
    }

    fn definition() -> serde_json::Value {
        serde_json::json!({
            "type": "scene", "pointers": ["0,0"], "timestamp": 0, "content": [],
            "metadata": {"main": "bin/index.js", "scene": {"base": "0,0", "parcels": ["0,0"]}}
        })
    }

    #[test]
    fn a_global_scene_leaves_the_parcels_alone() {
        let mut coordinator = waiting_for_global();
        coordinator.handle_scene_data(1, definition());
        assert_eq!(coordinator.cache_city_pointers[&Coord(0, 0)], "plaza");
        assert!(coordinator.cache_scene_data.contains_key("global"));
    }

    #[test]
    fn a_global_scene_dropped_while_it_downloads_leaves_the_parcels_alone() {
        let mut coordinator = waiting_for_global();
        coordinator._set_fixed_desired_entities_global_urns(vec![]);
        coordinator.handle_scene_data(1, definition());
        assert_eq!(coordinator.cache_city_pointers[&Coord(0, 0)], "plaza");
        assert!(!coordinator.cache_scene_data.contains_key("global"));
    }
}

/*#[cfg(test)]
mod tests {
    const TEST_URN: &str = "urn:decentraland:entity:bafkreias3hru4s64inlkwceqeghlolpjjfaqaxxmghvuyrcfzs6u5fmg2q?=&baseUrl=https://sdk-team-cdn.decentraland.org/ipfs/";
    const TEST_URN_HASH: &str = "bafkreias3hru4s64inlkwceqeghlolpjjfaqaxxmghvuyrcfzs6u5fmg2q";
    const TEST_POINTER_O_O_ID: &str = "b64-L3Vzci9zcmMvYXBwLzAuMC5ibGFuay1zY2VuZQ==";

    use super::*;

    fn wait_update_or_timeout(
        scene_entity_coordinator: &mut SceneEntityCoordinator,
        timeout_ms: u32,
    ) -> bool {
        let mut remaining_ms: i32 = timeout_ms as i32;
        while scene_entity_coordinator.pending_response() && remaining_ms > 0 {
            scene_entity_coordinator._update();
            std::thread::sleep(std::time::Duration::from_millis(10));
            remaining_ms -= 10;
        }
        remaining_ms > 0
    }

    #[test]
    fn test_scene_entity_coordinator() {
        // let mock_server = mock_server();
        // let entities_active_url = mock_server.url("/content/entities/active");
        // let content_url = mock_server.url("/");

        // TODO: the mock server is not working in the github actions
        // The test now is using the real server
        let entities_active_url =
            "https://sdk-test-scenes.decentraland.org/content/entities/active".to_string();
        let content_url =
            "https://sdk-team-cdn.decentraland.org/ipfs/goerli-plaza-main-latest/contents"
                .to_string();

        let mut scene_entity_coordinator = SceneEntityCoordinator::new(
            entities_active_url.clone(),
            content_url.clone(),
            false,
            None,
            None,
        );

        // Test scenes
        scene_entity_coordinator.set_scene_radius(0);
        scene_entity_coordinator.set_current_position(74, -7);
        scene_entity_coordinator._set_fixed_desired_entities_urns(vec![
            TEST_URN.to_string(),
            "unknown_entity+".to_string(),
        ]);
        assert!(wait_update_or_timeout(&mut scene_entity_coordinator, 10000));

        assert!(scene_entity_coordinator
            .get_loadable_scenes()
            .contains(&TEST_URN_HASH.to_string()));
        assert!(!scene_entity_coordinator
            .get_loadable_scenes()
            .contains(&TEST_POINTER_O_O_ID.to_string()));

        // Test parcels

        let mut scene_entity_coordinator =
            SceneEntityCoordinator::new(entities_active_url, content_url, true, None, None);
        scene_entity_coordinator.update_position(0, 0);

        assert!(wait_update_or_timeout(&mut scene_entity_coordinator, 10000));
        assert!(!scene_entity_coordinator
            .get_loadable_scenes()
            .contains(&TEST_URN_HASH.to_string()));
        assert!(scene_entity_coordinator
            .get_loadable_scenes()
            .contains(&TEST_POINTER_O_O_ID.to_string()));
    }
}

#[itest]
fn some() {
    tracing::debug!("this is a itest");
}
*/

#[cfg(test)]
mod empty_parcel_tests {
    use super::*;

    /// A coordinator standing on `(x, y)` that asked the realm for that parcel.
    fn asking_at(x: i16, y: i16) -> SceneEntityCoordinator {
        let mut coordinator = SceneEntityCoordinator::new(
            "https://peer.example.com/content/entities/active".into(),
            "https://peer.example.com/content/".into(),
            false,
            None,
            None,
        );
        coordinator.current_position = Coord(x, y);
        coordinator
            .requested_city_pointers
            .insert(1, HashSet::from([Coord(x, y)]));
        coordinator
    }

    #[test]
    fn a_parcel_the_realm_holds_no_scene_for_is_empty_once_it_answered() {
        let mut coordinator = asking_at(-9, -9);
        assert!(!coordinator.is_on_empty_parcel());

        coordinator.handle_entity_pointers(1, serde_json::json!([]));
        assert!(!coordinator.is_busy());
        assert!(coordinator.is_on_empty_parcel());
    }

    #[test]
    fn a_parcel_with_a_scene_is_not_empty() {
        let mut coordinator = asking_at(52, -52);
        coordinator
            .cache_city_pointers
            .insert(Coord(52, -52), "bafkscene".into());
        assert!(!coordinator.is_on_empty_parcel());
    }

    #[test]
    fn a_new_realm_has_not_answered_for_the_parcel_yet() {
        let mut coordinator = asking_at(-9, -9);
        coordinator.handle_entity_pointers(1, serde_json::json!([]));
        coordinator._config(String::new(), String::new(), false);
        coordinator.current_position = Coord(-9, -9);
        assert!(!coordinator.is_on_empty_parcel());
    }
}
