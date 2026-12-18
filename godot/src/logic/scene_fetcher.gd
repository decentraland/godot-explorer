class_name SceneFetcher
extends Node

signal parcels_processed(parcel_filled, empty)
signal report_scene_load(done: bool, is_new_loading: bool, pending: int)
signal notify_pending_loading_scenes(is_pending: bool)
signal player_parcel_changed(new_position: Vector2i)

const PARCEL_SIZE: float = 16.0
const PARCEL_HALF_SIZE: float = 8.0

const ADAPTATION_LAYER_URL: String = "https://renderer-artifacts.decentraland.org/sdk6-adaption-layer/main/index.min.js"
const FIXED_LOCAL_ADAPTATION_LAYER: String = ""
const INVALID_PARCEL := Vector2i(-1000, -1000)
const CACHE_DRAIN_TIMEOUT_MS := 10000

## How long a deleted model keeps swallowing change events for its own path.
## Slightly above the preview server's 800ms debounce, so the trailing event a
## delete emits lands inside the window while a human re-creating a file does not.
const REMOVED_MODEL_GRACE_MS := 1500


class SceneItem:
	extends RefCounted
	var main_js_req_id: int = -1
	var main_crdt_req_id: int = -1

	var id: String = ""
	var scene_entity_definition: DclSceneEntityDefinition = null
	var scene_number_id: int = -1
	var parcels: Array[Vector2i] = []
	var is_global: bool = false


var current_position: Vector2i = INVALID_PARCEL
var current_scene_entity_id: String = ""

var islands_manager: DclFloatingIslandsManager = null
var loaded_scenes: Dictionary = {}
var wall_manager: FloatingIslandWalls = null
var scene_entity_coordinator: SceneEntityCoordinator = SceneEntityCoordinator.new()
var last_version_updated: int = -1
var last_version_checked: int = -1
var last_scene_group_hash: String = ""

var base_floor_manager: BaseFloorManager = null

var desired_portable_experiences_urns: Array[String] = []

# Dynamic loading mode: enables continuous scene loading/unloading without terrain generation
# Used for deep links to custom realms - provides smooth loading without freezes
var _use_dynamic_loading: bool = false

# Flag to skip loading screen during reload operations (teleports, scene reloads, etc.)
# This is a one-shot flag that gets reset after use
var _is_reloading: bool = false

# When true, the current reload is a hot reload from the preview WebSocket
# Hot reloads skip the loading screen for a smoother development experience
var _is_hot_reloading: bool = false

# Flag to purge cache on first scene load in preview mode
# This prevents the race condition where cached content is used before
# the WebSocket SCENE_UPDATE can trigger a reload
var _purge_cache_on_first_load: bool = false

var _cold_reload_in_flight: bool = false
var _cold_reload_scene_id := ""

# This counter is to control the async-flow
var _scene_changed_counter: int = 0

var _debugging_js_scene_id: String = ""

var _bypass_loading_check: bool = false

# Track the target parcel during teleport to ensure correct spawn point
var _teleport_target_parcel: Vector2i = INVALID_PARCEL

# Track if the coordinator has been configured (config() called)
var _coordinator_configured: bool = false

# Mirrors the candidate set handed to `islands_manager` so `is_scene_loaded`
# and the `parcels_processed` signal can enumerate empty parcels without
# querying Rust.
var _candidate_set: Dictionary = {}
var _last_candidate_parcels: Array[Vector2i] = []

# Coalesces multiple `_regenerate_floating_islands.call_deferred()` requests
# into a single regen pass — without this, spawning N scenes in one frame
# triggers N rebuild cycles back-to-back.
var _regen_scheduled: bool = false

# If set, the manager's next `generation_complete` should teleport the player
# onto this parcel (empty-parcel spawn flow). Cleared after use.
var _pending_empty_parcel_spawn: Vector2i = INVALID_PARCEL

# Preview WebSocket for hot reload
var _preview_ws := PreviewWebSocket.new()

# Models dropped by an UMT_REMOVE, as src -> Time.get_ticks_msec().
#
# Deleting a file makes the server emit *both* an immediate UMT_REMOVE and, up to
# one debounce window later, an UMT_CHANGE for the same (now missing) path. Both
# arrive as "change event with no mapping entry", which is also what a re-created
# file looks like — so without this the paired event is mistaken for a recovery
# and triggers a pointless full reload right after every delete.
var _recently_removed_models: Dictionary = {}


func get_preview_ws() -> PreviewWebSocket:
	return _preview_ws


func _ready():
	Global.realm.realm_changed.connect(self._on_realm_changed)

	add_child(_preview_ws)
	_preview_ws.scene_update.connect(_on_preview_scene_update)
	_preview_ws.model_update.connect(async_on_preview_model_update)

	# Initialize wall manager and base floor manager only for floating islands mode
	if is_using_floating_islands():
		wall_manager = FloatingIslandWalls.new()
		add_child(wall_manager)

		base_floor_manager = BaseFloorManager.new()
		base_floor_manager.name = "BaseFloorManager"
		add_child(base_floor_manager)

		islands_manager = DclFloatingIslandsManager.new()
		islands_manager.name = "FloatingIslandsManager"
		add_child(islands_manager)
		islands_manager.generation_progress.connect(_on_islands_generation_progress)
		islands_manager.generation_complete.connect(_on_islands_generation_complete)

	# Set scene radius based on mode:
	# - Floating islands: radius 5 to load scenes within range (avoids loading all scattered scenes)
	# - City/test mode: radius 0 for precise coordinate-based loading
	var scene_radius = 5 if _use_dynamic_loading else 0
	scene_entity_coordinator.set_scene_radius(scene_radius)

	Global.scene_runner.scene_killed.connect(self.on_scene_killed)
	Global.scene_runner.scene_crashed.connect(self._on_scene_crashed)
	Global.scene_runner.low_memory_warning.connect(self._on_low_memory_warning)
	Global.loading_finished.connect(self.on_loading_finished)


func get_current_spawn_point():
	var current_scene_data = get_current_scene_data()
	if current_scene_data == null:
		return null

	return current_scene_data.scene_entity_definition.get_global_spawn_position()


func on_loading_finished():
	if not _cold_reload_scene_id.is_empty():
		var scene_id := _cold_reload_scene_id
		_cold_reload_scene_id = ""
		var current := get_current_scene_data()
		if current == null or current.scene_number_id == -1:
			Global.modal_manager.async_show_scene_crash_modal(scene_id)
			return
	var spawn_parcel = current_position
	if is_using_floating_islands() and _teleport_target_parcel != INVALID_PARCEL:
		spawn_parcel = _teleport_target_parcel
		_teleport_target_parcel = INVALID_PARCEL

	var scene_data = get_scene_data(spawn_parcel)
	if scene_data != null:
		var target_position = scene_data.scene_entity_definition.get_global_spawn_position()
		if target_position != null:
			# Trust the spawn point position, move up if inside a collider
			var valid_position := _find_valid_spawn_position(target_position)
			Global.get_explorer().move_to(valid_position, true, false)  # skip stuck check, position already validated


func on_scene_killed(killed_scene_id, _entity_id):
	for scene_entity_id in loaded_scenes.keys():
		var scene: SceneItem = loaded_scenes[scene_entity_id]
		if scene.scene_number_id == killed_scene_id:
			loaded_scenes.erase(scene_entity_id)
			return


func _on_scene_crashed(crashed_scene_id: int, entity_id: String) -> void:
	var current_scene_id: int = Global.scene_runner.get_current_parcel_scene_id()
	if crashed_scene_id != current_scene_id:
		return
	if Global.modal_manager != null:
		Global.modal_manager.async_show_scene_crash_modal(entity_id)


# The memory monitor detected critical pressure with nothing left to evict but
# the current scene (issue #2002). Instead of killing it, we warn and let the
# user choose: "Continue anyway" (keep going, verbose logging) or "Back to
# Discover". Rust emits this once per pressure episode for the current scene.
# Android keeps playing without the modal (product decision); the metric still goes out.
func _on_low_memory_warning(
	_scene_id: int, entity_id: String, footprint_mb: int, available_mb: int
) -> void:
	var show_modal := not Global.is_android()
	# Flush eagerly: the OS may kill the app shortly after this warning.
	if Global.metrics != null:
		var extra := {
			"entity_id": entity_id,
			"footprint_mb": footprint_mb,
			"available_mb": available_mb,
			"platform": OS.get_name(),
			"modal_shown": show_modal,
		}
		Global.metrics.track_screen_viewed("LOW_MEMORY_WARNING", JSON.stringify(extra))
		Global.metrics.flush.call_deferred()
	if show_modal and Global.modal_manager != null:
		Global.modal_manager.async_show_low_memory_warning_modal()


func get_current_scene_data() -> SceneItem:
	return get_scene_data(current_position)


func get_scene_data(coord: Vector2i) -> SceneItem:
	var scene_entity_id := scene_entity_coordinator.get_scene_entity_id(coord)
	if scene_entity_id.is_empty():
		return null

	return loaded_scenes.get(scene_entity_id)


## Returns the scene entity definition covering the given parcel, or null when
## the coordinator has not (yet) mapped that parcel to a scene.
func get_scene_definition_at(coord: Vector2i) -> DclSceneEntityDefinition:
	var scene_entity_id := scene_entity_coordinator.get_scene_entity_id(coord)
	if scene_entity_id.is_empty():
		return null
	return scene_entity_coordinator.get_scene_definition(scene_entity_id)


func get_scene_data_by_scene_id(scene_id: int) -> SceneItem:
	for scene: SceneItem in loaded_scenes.values():
		if scene.scene_number_id == scene_id:
			return scene

	return null


func set_scene_radius(value: int):
	scene_entity_coordinator.set_scene_radius(value)


## Enables or disables dynamic loading mode.
## In dynamic loading mode:
## - Scenes are loaded/unloaded continuously as the player moves
## - No loading screen is shown
## - No floating island terrain is generated (just simple grass floors)
## This mode is used for deep links to custom realms to provide smooth loading.
func set_dynamic_loading_mode(enabled: bool) -> void:
	if _use_dynamic_loading == enabled:
		return

	_use_dynamic_loading = enabled
	var scene_radius = 5 if _use_dynamic_loading else 0
	scene_entity_coordinator.set_scene_radius(scene_radius)

	if enabled:
		# Clear floating island state when enabling dynamic mode
		last_scene_group_hash = ""
		_clear_floating_islands_state()


func is_dynamic_loading_mode() -> bool:
	return _use_dynamic_loading


# gdlint:ignore = async-function-name
func _process(_dt):
	if not _coordinator_configured:
		return
	scene_entity_coordinator.update()

	var version := scene_entity_coordinator.get_version()
	# A failed pointer fetch has no scene to start a LoadingSession. Don't leave
	# the screen waiting for a completion signal that will never come.
	if not _cold_reload_scene_id.is_empty() and _is_reloading:
		if scene_entity_coordinator.is_busy():
			return
		if get_scene_definition_at(current_position) == null:
			_is_reloading = false
			last_version_updated = version
			Global.get_explorer().loading_ui.hide_loading_screen("Failed")
			return

	# Use continuous loading when:
	# - Not using floating islands (test/renderer mode)
	# - OR dynamic loading mode is enabled (deep link to custom realm)
	var use_continuous_loading = not is_using_floating_islands() or _use_dynamic_loading
	if use_continuous_loading:
		if version != last_version_updated:
			last_version_updated = scene_entity_coordinator.get_version()
			await _async_on_desired_scene_changed()
		return

	# Once we're here, we need the logic of selected time to process the desired change
	var scene_entity_id := scene_entity_coordinator.get_scene_entity_id(current_position)

	# Skip processing when at invalid initial position to avoid spam
	var is_invalid_position = current_position == INVALID_PARCEL

	# Check if there's an actual change (not just empty -> empty)
	var has_actual_change = (
		scene_entity_id != current_scene_entity_id
		and not (scene_entity_id.is_empty() and current_scene_entity_id.is_empty())
	)

	if _bypass_loading_check or (has_actual_change and not is_invalid_position):
		current_scene_entity_id = scene_entity_id
		_bypass_loading_check = false

		if version != last_version_updated:
			last_version_updated = scene_entity_coordinator.get_version()
			notify_pending_loading_scenes.emit(false)
			await _async_on_desired_scene_changed()
	elif version != last_version_updated:
		# Version changed but we're in the same scene - still need to update for dynamic loading
		last_version_updated = scene_entity_coordinator.get_version()
		await _async_on_desired_scene_changed()
	elif version != last_version_checked:
		last_version_checked = version
		if _is_there_any_new_scene_to_load():
			notify_pending_loading_scenes.emit(true)


func is_scene_loaded(x: int, z: int) -> bool:
	return get_parcel_scene_id(x, z) != -1 or _candidate_set.has(Vector2i(x, z))


func get_parcel_scene_id(x: int, z: int) -> int:
	for scene_id in loaded_scenes.keys():
		var scene: SceneItem = loaded_scenes[scene_id]
		if scene.scene_number_id != -1:
			for pos in scene.parcels:
				if pos.x == x and pos.y == z:
					return scene.scene_number_id
	return -1


func _is_there_any_new_scene_to_load() -> bool:
	var d = scene_entity_coordinator.get_desired_scenes()
	var loadable_scenes = d.get("loadable_scenes", [])

	for scene_id in loadable_scenes:
		if not loaded_scenes.has(scene_id):
			var scene_definition = scene_entity_coordinator.get_scene_definition(scene_id)
			if scene_definition != null:
				return true
	return false


func _async_on_desired_scene_changed():
	var desired_scenes = scene_entity_coordinator.get_desired_scenes()
	var loadable_scenes: Array = desired_scenes.get("loadable_scenes", [])
	Global.scene_runner.loading_mark_discovery()

	_scene_changed_counter += 1
	var counter_this_call := _scene_changed_counter

	# Capture reloading flags - only consume them when there are scenes to load
	# This ensures we don't lose the flag if coordinator hasn't discovered scenes yet
	var is_reloading_now := _is_reloading
	var is_hot_reloading_now := _is_hot_reloading
	if not loadable_scenes.is_empty():
		_is_reloading = false
		_is_hot_reloading = false

	# Determine if we should show a loading screen
	# Show loading screen when:
	# - We have no scenes loaded AND there are scenes to load
	# - We're in floating islands mode
	# - Either NOT in dynamic loading mode, OR this is a teleport (user expects to wait)
	# - NOT a hot reload (preview WebSocket) — hot reloads skip loading screen
	var new_loading = (
		loaded_scenes.is_empty()
		and not loadable_scenes.is_empty()
		and is_using_floating_islands()
		and (not _use_dynamic_loading or is_reloading_now)
		and not is_hot_reloading_now
	)

	# Start a new loading session if we need to load scenes
	# The loading session tracks progress through the Rust-based LoadingSession
	var scenes_to_load: PackedStringArray = PackedStringArray()
	var loading_promises: Array = []

	for scene_id in loadable_scenes:
		var should_load = false
		if not loaded_scenes.has(scene_id):
			should_load = true
		else:
			# Check if scene is actually loaded or still loading (scene_number_id == -1)
			var scene: SceneItem = loaded_scenes[scene_id]
			if scene.scene_number_id != -1:
				# Scene is fully loaded
				new_loading = false

		if should_load:
			var scene_definition = scene_entity_coordinator.get_scene_definition(scene_id)
			if scene_definition != null:
				scenes_to_load.append(scene_id)
				loading_promises.push_back(async_load_scene.bind(scene_id, scene_definition))
			else:
				printerr("should load scene_id ", scene_id, " but data is empty")
				# Report as fetched (with null definition) so loading session can progress
				Global.scene_runner.report_scene_fetched(scene_id)

	# Start a loading session for the new scenes (cancels any existing session)
	var loading_session_started := false
	if scenes_to_load.size() > 0 and new_loading:
		Global.scene_runner.start_loading_session(scenes_to_load)
		loading_session_started = true

	# Keep the old signal for backwards compatibility
	report_scene_load.emit(false, new_loading, loadable_scenes.size())

	await PromiseUtils.async_all(loading_promises)

	# If there is other calls processing the scene, early return
	# 	the next block of code will be executed by the last request
	if counter_this_call != _scene_changed_counter:
		return

	# Get current loadable/keep_alive scenes (they may have changed while loading)
	var current_desired = scene_entity_coordinator.get_desired_scenes()
	var current_loadable = current_desired.get("loadable_scenes", [])
	var current_keep_alive = current_desired.get("keep_alive_scenes", [])

	# Clean up old scenes that are no longer needed
	var scenes_to_remove = []
	for scene_id in loaded_scenes.keys():
		var should_keep = current_loadable.has(scene_id) or current_keep_alive.has(scene_id)

		if not should_keep:
			var scene: SceneItem = loaded_scenes[scene_id]
			# Don't kill or remove scenes that are still loading (scene_number_id == -1)
			# Don't kill or remove global scenes
			if not scene.is_global and scene.scene_number_id != -1:
				Global.scene_runner.kill_scene(scene.scene_number_id)
				if base_floor_manager:
					base_floor_manager.remove_scene_floors(scene.id)
				scenes_to_remove.append(scene_id)

	for scene_id in scenes_to_remove:
		loaded_scenes.erase(scene_id)

	# Skip floating island generation in test/renderer modes or dynamic loading mode
	# Dynamic loading mode uses simple grass floors without complex terrain
	var use_floating_islands = is_using_floating_islands() and not _use_dynamic_loading

	# Clear floating island state when switching to dynamic loading
	if not use_floating_islands and !last_scene_group_hash.is_empty():
		last_scene_group_hash = ""
		_clear_floating_islands_state()

	if use_floating_islands:
		# Wait for coordinator to finish fetching all scene metadata before generating islands
		# This ensures we know all occupied parcels before creating the terrain
		var max_wait_frames := 300  # ~5 seconds at 60fps
		var wait_frames := 0
		var coordinator_was_busy := scene_entity_coordinator.is_busy()

		while scene_entity_coordinator.is_busy() and wait_frames < max_wait_frames:
			coordinator_was_busy = true
			await get_tree().process_frame
			wait_frames += 1
			# Check if a new call to this function was made while waiting
			if counter_this_call != _scene_changed_counter:
				return

		# If coordinator was never busy and we're reloading, wait a bit for it to start
		# This handles the case where realm just changed and coordinator hasn't queued requests yet
		if not coordinator_was_busy and is_reloading_now:
			var startup_wait := 0
			while not scene_entity_coordinator.is_busy() and startup_wait < 30:  # ~0.5s at 60fps
				await get_tree().process_frame
				startup_wait += 1
				if counter_this_call != _scene_changed_counter:
					return

			# Now wait for it to finish
			while scene_entity_coordinator.is_busy() and wait_frames < max_wait_frames:
				coordinator_was_busy = true
				await get_tree().process_frame
				wait_frames += 1
				if counter_this_call != _scene_changed_counter:
					return

		if wait_frames >= max_wait_frames:
			printerr(
				"WARNING: Timed out waiting for scene_entity_coordinator to finish fetching scenes"
			)

		# After waiting, check if new scenes were discovered and load them
		var final_desired = scene_entity_coordinator.get_desired_scenes()
		var final_loadable = final_desired.get("loadable_scenes", [])
		var new_scenes_to_load: PackedStringArray = PackedStringArray()
		var new_loading_promises: Array = []

		for scene_id in final_loadable:
			if not loaded_scenes.has(scene_id):
				var scene_definition = scene_entity_coordinator.get_scene_definition(scene_id)
				if scene_definition != null:
					new_scenes_to_load.append(scene_id)
					new_loading_promises.push_back(
						async_load_scene.bind(scene_id, scene_definition)
					)

		# Start a loading session for newly discovered scenes
		if new_scenes_to_load.size() > 0:
			Global.scene_runner.start_loading_session(new_scenes_to_load)
			loading_session_started = true

		if new_loading_promises.size() > 0:
			await PromiseUtils.async_all(new_loading_promises)
			# Check again if a new call was made while loading
			if counter_this_call != _scene_changed_counter:
				return

		_regenerate_floating_islands()

		# If no loading session was started but we're in floating islands mode,
		# emit loading_complete to hide the loading screen (e.g., teleporting to empty parcel)
		# Only emit if:
		# - Coordinator was busy at some point (meaning it fetched and found no scenes), OR
		# - We're not in a reloading state (normal update, not teleport/realm change)
		if (
			not loading_session_started
			and not Global.scene_runner.has_active_loading_session()
			and (coordinator_was_busy or not is_reloading_now)
		):
			Global.scene_runner.loading_complete.emit(-1)

	var empty_parcels_coords = []
	if use_floating_islands and !last_scene_group_hash.is_empty():
		empty_parcels_coords = _last_candidate_parcels.duplicate()
	# Note: In test/renderer mode (use_floating_islands = false), we don't render empty parcels at all
	# This prevents grass/terrain from appearing in scene snapshots

	var parcel_filled = []
	for scene: SceneItem in loaded_scenes.values():
		parcel_filled.append_array(scene.parcels)

	# Always emit new_loading=false when done=true to properly dismiss the loading screen
	report_scene_load.emit(true, false, loadable_scenes.size())
	parcels_processed.emit(parcel_filled, empty_parcels_coords)


func _on_realm_changed():
	_cold_reload_scene_id = ""
	var content_base_url = Global.realm.content_base_url

	Global.get_config().last_realm_joined = Global.realm.realm_url
	Global.get_config().save_to_settings_file()

	# In preview mode, purge cache on first scene load to avoid using stale cached content
	# This prevents the race condition where cached content is used before
	# the WebSocket SCENE_UPDATE can trigger a reload
	var is_preview_mode = Global.cli.preview_mode or not Global.deep_link_obj.preview.is_empty()
	if is_preview_mode:
		_purge_cache_on_first_load = true

	# Check if we should use dynamic loading mode
	# Dynamic loading is enabled via deep link parameter: &dynamic-scene-loading=true
	# This works for any realm including Genesis City
	var deep_link_dynamic = (
		Global.deep_link_obj.dynamic_scene_loading if Global.deep_link_obj else false
	)
	var should_use_dynamic = deep_link_dynamic and is_using_floating_islands()
	set_dynamic_loading_mode(should_use_dynamic)

	var scenes_urns: Array = Global.realm.realm_about.get("configurations", {}).get("scenesUrn", [])

	# Force floating island recreation on realm change
	last_scene_group_hash = ""

	if not Global.realm.realm_city_loader_content_base_url.is_empty():
		content_base_url = Global.realm.realm_city_loader_content_base_url

	# Use floating islands mode (single scene) by default
	# Only use dynamic city mode (radius-based) in test/renderer modes
	var should_load_city_pointers = not is_using_floating_islands()

	scene_entity_coordinator.config(
		content_base_url + "entities/active", content_base_url, should_load_city_pointers
	)
	_coordinator_configured = true
	scene_entity_coordinator.set_fixed_desired_entities_urns(scenes_urns)
	scene_entity_coordinator.set_current_position(current_position.x, current_position.y)

	set_portable_experiences_urns(self.desired_portable_experiences_urns)

	for scene: SceneItem in loaded_scenes.values():
		if not scene.is_global and scene.scene_number_id != -1:
			Global.scene_runner.kill_scene(scene.scene_number_id)

	_clear_floating_islands_state()

	loaded_scenes = {}


func set_portable_experiences_urns(urns: Array[String]) -> void:
	var global_scenes_urns: Array = (
		Global.realm.realm_about.get("configurations", {}).get("globalScenesUrn", []).duplicate()
	)

	desired_portable_experiences_urns = urns
	global_scenes_urns.append_array(desired_portable_experiences_urns)
	scene_entity_coordinator.set_fixed_desired_entities_global_urns(global_scenes_urns)


func get_scene_by_req_id(request_id: int):
	for scene: SceneItem in loaded_scenes.values():
		if scene.main_js_req_id == request_id or scene.main_crdt_req_id == request_id:
			return scene

	return null


func is_using_floating_islands() -> bool:
	return not (Global.cli.scene_test_mode or Global.cli.scene_renderer_mode)


func _unload_scenes_except_current(current_scene_id: int) -> void:
	var scenes_to_remove = []

	for scene_id in loaded_scenes:
		var scene: SceneItem = loaded_scenes[scene_id]
		if scene.scene_number_id != current_scene_id and scene.scene_number_id != -1:
			# Kill the scene
			Global.scene_runner.kill_scene(scene.scene_number_id)
			# Remove base floors
			if base_floor_manager:
				base_floor_manager.remove_scene_floors(scene.id)
			scenes_to_remove.append(scene_id)

	# Remove from loaded_scenes
	for scene_id in scenes_to_remove:
		loaded_scenes.erase(scene_id)


## Reset all per-session scene bookkeeping so the next login starts from a clean
## slate. Called from Global.sign_out(). The Rust scenes themselves are torn down
## by scene_runner.kill_all_scenes(); here we drop the GDScript-side state and the
## floating-island / floor / wall visuals that still reference them. The scene
## entity coordinator is left as-is: the next realm change reconfigures it via
## config() / set_fixed_desired_entities_urns().
func reset_for_logout() -> void:
	# The coordinator still holds the departed realm's desired scenes until config().
	_coordinator_configured = false
	_scene_changed_counter += 1
	_cold_reload_scene_id = ""
	_is_reloading = false
	_is_hot_reloading = false
	loaded_scenes.clear()
	current_position = INVALID_PARCEL
	current_scene_entity_id = ""
	last_version_updated = -1
	last_version_checked = -1
	last_scene_group_hash = ""
	desired_portable_experiences_urns.clear()

	if is_instance_valid(islands_manager):
		islands_manager.clear_all()
	if is_instance_valid(wall_manager):
		wall_manager.clear_walls()
	if is_instance_valid(base_floor_manager):
		base_floor_manager.clear_all_floors()


## Coalesced entry point for callers that may fire several regen requests in
## the same frame (e.g. spawning multiple scenes via `call_deferred`).
func _request_regenerate_floating_islands() -> void:
	if _regen_scheduled:
		return
	_regen_scheduled = true
	_regenerate_floating_islands.call_deferred()


## Returns true when the single loaded world / local-dev scene opts out of the
## auto-generated landscape terrain via scene.json `landscapeTerrain: false`.
## Genesis City always ignores the flag, and multi-scene setups are deferred
## (terrain stays on) to match Unity Explorer's feature-parity behavior.
func _should_disable_landscape_terrain() -> bool:
	if Global.realm == null:
		return false
	if Realm.is_genesis_city(Global.realm.realm_name):
		return false

	var single_scene: SceneItem = null
	for scene_id in loaded_scenes.keys():
		var scene: SceneItem = loaded_scenes[scene_id]
		if scene.is_global:
			continue
		if single_scene != null:
			return false
		single_scene = scene

	if single_scene == null or single_scene.scene_entity_definition == null:
		return false
	return not single_scene.scene_entity_definition.is_landscape_terrain_enabled()


func _regenerate_floating_islands() -> void:
	_regen_scheduled = false
	# Guard against overlapping generation
	if islands_manager == null:
		return

	# Honor scene.json `landscapeTerrain: false`: skip terrain for opted-out single-scene
	# worlds. Never starts the floating-islands loading phase, so no "terrain loaded" event
	# fires and the loading session treats it as skipped (reaches 100%).
	if _should_disable_landscape_terrain():
		_clear_floating_islands_state()
		last_scene_group_hash = ""
		return

	# Collect parcels from ALL loaded scenes (not just player's current scene)
	var all_scene_parcels = []
	for scene_id in loaded_scenes.keys():
		var scene: SceneItem = loaded_scenes[scene_id]

		# Include parcels from all non-global scenes (including those still loading)
		# We know their parcels from metadata even before they're fully spawned
		if not scene.is_global:
			for parcel in scene.parcels:
				all_scene_parcels.append(parcel)

	var is_empty_parcel_mode := all_scene_parcels.is_empty()
	var empty_parcel_center := INVALID_PARCEL

	if is_empty_parcel_mode:
		# No scenes loaded - use current position as center of the floating island
		var target_parcel = current_position
		if _teleport_target_parcel != INVALID_PARCEL:
			target_parcel = _teleport_target_parcel

		if target_parcel == INVALID_PARCEL:
			return

		empty_parcel_center = target_parcel
		all_scene_parcels = [target_parcel]

	var current_scene_group_hash: String = str(all_scene_parcels.hash())

	# Skip if same scene configuration
	if !last_scene_group_hash.is_empty() and last_scene_group_hash == current_scene_group_hash:
		return

	last_scene_group_hash = current_scene_group_hash

	var min_x = all_scene_parcels[0].x
	var max_x = all_scene_parcels[0].x
	var min_z = all_scene_parcels[0].y
	var max_z = all_scene_parcels[0].y

	for parcel in all_scene_parcels:
		min_x = min(min_x, parcel.x)
		max_x = max(max_x, parcel.x)
		min_z = min(min_z, parcel.y)
		max_z = max(max_z, parcel.y)

	var scene_parcel_set = {}
	for parcel in all_scene_parcels:
		scene_parcel_set[Vector2i(parcel.x, parcel.y)] = true

	var padding = 2
	var candidates: Array[Vector2i] = []
	var corner_bytes := PackedByteArray()

	for x in range(min_x - padding, max_x + padding + 1):
		for z in range(min_z - padding, max_z + padding + 1):
			var coord = Vector2i(x, z)
			if scene_parcel_set.has(coord):
				continue
			if is_empty_parcel_mode and coord == empty_parcel_center:
				# Added below with all-LOADED neighbors.
				continue
			var config = _calculate_parcel_adjacency(
				x,
				z,
				min_x - padding,
				max_x + padding,
				min_z - padding,
				max_z + padding,
				scene_parcel_set
			)
			candidates.append(coord)
			_append_corner_config_bytes(corner_bytes, config)

	if is_empty_parcel_mode and empty_parcel_center != INVALID_PARCEL:
		var center_config := CornerConfiguration.new()
		center_config.north = CornerConfiguration.ParcelState.LOADED
		center_config.south = CornerConfiguration.ParcelState.LOADED
		center_config.east = CornerConfiguration.ParcelState.LOADED
		center_config.west = CornerConfiguration.ParcelState.LOADED
		center_config.northwest = CornerConfiguration.ParcelState.LOADED
		center_config.northeast = CornerConfiguration.ParcelState.LOADED
		center_config.southwest = CornerConfiguration.ParcelState.LOADED
		center_config.southeast = CornerConfiguration.ParcelState.LOADED
		candidates.append(empty_parcel_center)
		_append_corner_config_bytes(corner_bytes, center_config)

	var total := candidates.size()

	if wall_manager:
		wall_manager.clear_walls()
		wall_manager.create_walls_for_bounds(min_x, max_x, min_z, max_z, padding)

	_candidate_set.clear()
	_last_candidate_parcels = candidates.duplicate()
	for coord in candidates:
		_candidate_set[coord] = true

	_pending_empty_parcel_spawn = empty_parcel_center if is_empty_parcel_mode else INVALID_PARCEL

	Global.scene_runner.start_floating_islands(total)
	islands_manager.set_player_parcel(current_position)
	islands_manager.set_candidate_parcels(candidates, corner_bytes)


func _append_corner_config_bytes(buffer: PackedByteArray, config: CornerConfiguration) -> void:
	buffer.append(config.north)
	buffer.append(config.south)
	buffer.append(config.east)
	buffer.append(config.west)
	buffer.append(config.northwest)
	buffer.append(config.northeast)
	buffer.append(config.southwest)
	buffer.append(config.southeast)


func _on_islands_generation_progress(created: int, total: int) -> void:
	Global.scene_runner.report_floating_islands_progress(created, total)


func _on_islands_generation_complete() -> void:
	Global.scene_runner.finish_floating_islands()
	if _pending_empty_parcel_spawn != INVALID_PARCEL:
		var target := _pending_empty_parcel_spawn
		_pending_empty_parcel_spawn = INVALID_PARCEL
		_async_spawn_on_empty_parcel(target)


func _clear_floating_islands_state() -> void:
	if islands_manager:
		islands_manager.clear_all()
	_candidate_set.clear()
	_last_candidate_parcels.clear()
	_pending_empty_parcel_spawn = INVALID_PARCEL
	if wall_manager:
		wall_manager.clear_walls()


func _async_spawn_on_empty_parcel(parcel: Vector2i) -> void:
	# Wait one more physics frame to ensure collision shape is ready
	await get_tree().physics_frame
	var parcel_center := Vector3(
		parcel.x * PARCEL_SIZE + PARCEL_HALF_SIZE, 0, -parcel.y * PARCEL_SIZE - PARCEL_HALF_SIZE
	)
	# Trust the spawn point position, move up if inside a collider
	var valid_position := _find_valid_spawn_position(parcel_center)
	Global.get_explorer().move_to(valid_position, true, false)  # skip stuck check, position already validated


## Finds a valid spawn position by trusting the spawn point and moving up if inside a collider.
## This avoids the issue where raycasting from above causes players to spawn on top of tall objects.
func _find_valid_spawn_position(spawn_position: Vector3) -> Vector3:
	var space_state := get_tree().root.get_world_3d().direct_space_state
	var check_position := spawn_position

	# Create a small sphere query to check for collisions at player position
	var query := PhysicsShapeQueryParameters3D.new()
	var sphere := SphereShape3D.new()
	sphere.radius = 0.3  # Small check radius
	query.shape = sphere
	# Layer 1 = scene geometry, Layer 2 = empty parcel terrain
	query.collision_mask = 3
	query.collide_with_bodies = true
	query.collide_with_areas = false

	# Move up in small increments until we find a clear position
	var max_iterations := 50  # Prevent infinite loop (50m max)
	for i in range(max_iterations):
		query.transform = Transform3D(Basis.IDENTITY, check_position)
		var results := space_state.intersect_shape(query, 1)

		if results.is_empty():
			return check_position  # Found clear position

		check_position.y += 1.0  # Move up 1 meter

	# Fallback: return original position if nothing found
	return spawn_position


func update_position(new_position: Vector2i, is_teleport: bool) -> void:
	# Skip only if not teleporting and position hasn't changed
	# Always process teleports, even to the same location (to force scene reload)
	if current_position == new_position and !is_teleport:
		return

	# For teleports to the same position, we still want to reload the scene
	var position_changed = current_position != new_position
	current_position = new_position

	if is_teleport:
		_cold_reload_scene_id = ""
		_teleport_target_parcel = new_position

		# Mark as reloading to show loading screen even in dynamic loading mode
		# This ensures scenes are properly loaded before user interaction
		_is_reloading = true

		# If teleporting to the same position, force scene processing even if we're in the same scene entity
		if not position_changed:
			if is_using_floating_islands():
				_bypass_loading_check = true

		for scene_id in loaded_scenes.keys():
			var scene: SceneItem = loaded_scenes[scene_id]
			if not scene.is_global and scene.scene_number_id != -1:
				Global.scene_runner.kill_scene(scene.scene_number_id)
				if base_floor_manager:
					base_floor_manager.remove_scene_floors(scene.id)

		loaded_scenes.clear()

		# Clear floating island hash to force regeneration on next load
		last_scene_group_hash = ""

	# Update coordinator position when:
	# - Not using floating islands (test/renderer mode)
	# - OR is a teleport
	# - OR dynamic loading mode is enabled (need continuous position updates)
	# Only if coordinator has been configured (to avoid errors during initialization)
	if _coordinator_configured:
		if not is_using_floating_islands() or is_teleport or _use_dynamic_loading:
			scene_entity_coordinator.set_current_position(current_position.x, current_position.y)

	if islands_manager:
		islands_manager.set_player_parcel(new_position)

	player_parcel_changed.emit(new_position)


func async_load_scene(
	scene_entity_id: String, scene_entity_definition: DclSceneEntityDefinition
) -> Promise:
	# Check if scene is already in loaded_scenes
	if loaded_scenes.has(scene_entity_id):
		var existing_scene: SceneItem = loaded_scenes[scene_entity_id]
		printerr(
			"WARNING: Scene already in loaded_scenes! scene_number_id:",
			existing_scene.scene_number_id
		)

	var parcels := scene_entity_definition.get_parcels()

	var scene_item: SceneItem = SceneItem.new()
	scene_item.id = scene_entity_id
	scene_item.scene_entity_definition = scene_entity_definition
	scene_item.scene_number_id = -1
	scene_item.parcels = parcels
	scene_item.is_global = scene_entity_definition.is_global()

	loaded_scenes[scene_entity_id] = scene_item

	# Warn if floating islands were already generated before this scene was discovered
	# This indicates a timing issue where scene_entity_coordinator discovered scenes late
	if is_using_floating_islands() and not _use_dynamic_loading:
		if not last_scene_group_hash.is_empty() and not scene_item.is_global:
			printerr(
				"WARNING: Scene ",
				scene_entity_id,
				" discovered after floating islands were generated. ",
				"Parcels: ",
				parcels,
				". Islands will be regenerated."
			)

	var content_mapping := scene_entity_definition.get_content_mapping()

	# In preview mode, purge cached files on first load to ensure fresh content
	# This prevents the race condition where cached content is used before
	# the WebSocket SCENE_UPDATE can trigger a reload
	if _purge_cache_on_first_load:
		_purge_cache_on_first_load = false
		var files: PackedStringArray = content_mapping.get_files()
		var purge_promises: Array = []
		for file_path in files:
			var file_hash = content_mapping.get_hash(file_path)
			purge_promises.push_back(Global.content_provider.purge_file(file_hash))
		# Await all purge operations to complete before fetching
		await PromiseUtils.async_all(purge_promises)

	# Optimized-assets manifest (`{entity}-optimized.json`, v6 layout: a plain
	# file, no zip) and the scene boot files (`{hash}.js`, `{hash}.crdt`) live in
	# the optimized bucket too; a 404 there just means "not optimized" and the
	# file comes from the content server instead. Everything starts together.
	var skip_optimized = (
		Global.is_xr() or Global.get_testing_scene_mode() or Global.cli.only_no_optimized
	)
	var opt_base: String = Global.content_provider.get_optimized_base_url()

	# `{entity}-boot.zip` carries the manifest + main.js + main.crdt in ONE
	# request, extracted into user://content under the same names the three
	# fetches below use — so on success those become disk hits. A 404 (or any
	# failure) just means the older layout: fall through to the three fetches.
	var boot_bundled := false
	var boot_files_cached := (
		FileAccess.file_exists("user://content/%s-optimized.json" % scene_entity_id)
		and (
			not scene_entity_definition.is_sdk7()
			or FileAccess.file_exists(
				Global.content_provider.get_cache_file_path(
					scene_entity_definition.get_main_js_hash()
				)
			)
		)
		and (
			scene_entity_definition.get_main_crdt_hash().is_empty()
			or FileAccess.file_exists(
				Global.content_provider.get_cache_file_path(
					scene_entity_definition.get_main_crdt_hash()
				)
			)
		)
	)
	if not skip_optimized and not boot_files_cached:
		var boot_zip: String = "%s-boot.zip" % scene_entity_id
		var boot_promise: Promise = Global.content_provider.fetch_boot_bundle(
			boot_zip, "%s/%s" % [opt_base, boot_zip]
		)
		var boot_res = await PromiseUtils.async_awaiter(boot_promise)
		if boot_res is PromiseError:
			printerr("Scene ", scene_entity_id, " boot bundle failed: ", boot_res.get_error())
		elif boot_res == true:
			boot_bundled = true

	var local_main_js_path: String = ""
	var script_promise: Promise = null
	var script_from_optimized := false
	if scene_entity_definition.is_sdk7():
		var script_path := scene_entity_definition.get_main_js_path()
		var script_hash := scene_entity_definition.get_main_js_hash()
		local_main_js_path = Global.content_provider.get_cache_file_path(script_hash)
		if (boot_bundled or boot_files_cached) and FileAccess.file_exists(local_main_js_path):
			pass  # extracted from the boot bundle / already cached
		elif not skip_optimized and not script_hash.is_empty():
			script_promise = Global.content_provider.fetch_file_by_url(
				script_hash, "%s/%s.js" % [opt_base, script_hash]
			)
			script_from_optimized = true
		else:
			script_promise = Global.content_provider.fetch_file(script_path, content_mapping)
	else:
		if (
			not FIXED_LOCAL_ADAPTATION_LAYER.is_empty()
			and FileAccess.file_exists(FIXED_LOCAL_ADAPTATION_LAYER)
		):
			local_main_js_path = String(FIXED_LOCAL_ADAPTATION_LAYER)
		else:
			var script_hash = "sdk-adaptation-layer.js"
			script_promise = Global.content_provider.fetch_file_by_url(
				script_hash, ADAPTATION_LAYER_URL
			)
			local_main_js_path = Global.content_provider.get_cache_file_path(script_hash)

	var manifest_name: String = "%s-optimized.json" % scene_entity_id
	var manifest_promise: Promise = null
	var manifest_bundled := (
		(boot_bundled or boot_files_cached)
		and FileAccess.file_exists("user://content/" + manifest_name)
	)
	if not skip_optimized and not manifest_bundled:
		manifest_promise = Global.content_provider.fetch_optimized_manifest(scene_entity_id)

	var main_crdt_file_hash := scene_entity_definition.get_main_crdt_hash()
	var local_main_crdt_path: String = String()
	var crdt_promise: Promise = null
	var crdt_from_optimized := false
	if not main_crdt_file_hash.is_empty():
		local_main_crdt_path = Global.content_provider.get_cache_file_path(main_crdt_file_hash)
		if (boot_bundled or boot_files_cached) and FileAccess.file_exists(local_main_crdt_path):
			pass  # extracted from the boot bundle / already cached
		elif not skip_optimized:
			crdt_promise = Global.content_provider.fetch_file_by_url(
				main_crdt_file_hash, "%s/%s.crdt" % [opt_base, main_crdt_file_hash]
			)
			crdt_from_optimized = true
		else:
			crdt_promise = Global.content_provider.fetch_file("main.crdt", content_mapping)

	if script_promise != null:
		var script_res = await PromiseUtils.async_awaiter(script_promise)
		if script_res is PromiseError and script_from_optimized:
			# Not in the optimized bucket (or it failed) - the content server has it.
			script_promise = Global.content_provider.fetch_file(
				scene_entity_definition.get_main_js_path(), content_mapping
			)
			script_res = await PromiseUtils.async_awaiter(script_promise)
		if script_res is PromiseError:
			printerr(
				"Scene ",
				scene_entity_id,
				" fail getting the script code content, error message: ",
				script_res.get_error()
			)
			# Still report as fetched (with error) so loading session can progress
			Global.scene_runner.report_scene_fetched(scene_entity_id)

			send_scene_failed_metrics(
				scene_entity_id, "script_fetch_failed", script_res.get_error()
			)

			return PromiseUtils.resolved(false)

	if crdt_promise != null:
		var res = await PromiseUtils.async_awaiter(crdt_promise)
		if res is PromiseError and crdt_from_optimized:
			crdt_promise = Global.content_provider.fetch_file("main.crdt", content_mapping)
			res = await PromiseUtils.async_awaiter(crdt_promise)
		if res is PromiseError:
			printerr(
				"Scene ",
				scene_entity_id,
				" fail getting the main crdt content, error message: ",
				res.get_error()
			)
			# Still report as fetched (with error) so loading session can progress
			Global.scene_runner.report_scene_fetched(scene_entity_id)

			send_scene_failed_metrics(scene_entity_id, "crdt_fetch_failed", res.get_error())

			return PromiseUtils.resolved(false)

	var manifest_ready := manifest_bundled
	if manifest_promise != null:
		var manifest_res = await PromiseUtils.async_awaiter(manifest_promise)
		if manifest_res is PromiseError:
			# A 404 is the expected "scene not optimized"; anything else is a real
			# download failure worth a metric (the scene still loads, runtime-processed).
			if not String(manifest_res.get_error()).contains("404"):
				printerr(
					"Scene ",
					scene_entity_id,
					" failed to download optimized manifest: ",
					manifest_res.get_error()
				)
				send_scene_failed_metrics(
					scene_entity_id, "manifest_download_failed", manifest_res.get_error()
				)
			# --only-optimized: Skip scene if it's not optimized
			if Global.cli.only_optimized:
				printerr("Scene ", scene_entity_id, " skipped (--only-optimized flag set)")
				# Still report as fetched so loading session can progress
				Global.scene_runner.report_scene_fetched(scene_entity_id)
				loaded_scenes.erase(scene_entity_id)
				return PromiseUtils.resolved(false)
		else:
			manifest_ready = true

	if manifest_ready:
		var manifest_path := "user://content/" + manifest_name
		var file = FileAccess.open(manifest_path, FileAccess.READ)
		if file:
			var json_string = file.get_as_text()
			file.close()
			var add_promise = Global.content_provider.load_optimized_assets_metadata(json_string)
			await PromiseUtils.async_awaiter(add_promise)
			print("Scene ", scene_entity_id, " optimized assets metadata loaded successfully.")
		else:
			printerr("Scene ", scene_entity_id, " failed to read optimized manifest")
			send_scene_failed_metrics(
				scene_entity_id,
				"optimized_scene_json_load_failed",
				error_string(FileAccess.get_open_error())
			)

	# the scene was removed while it was loading...
	if not loaded_scenes.has(scene_entity_id):
		printerr("Scene was removed while loading:", scene_entity_id)
		# Still report as fetched so loading session can progress
		Global.scene_runner.report_scene_fetched(scene_entity_id)
		send_scene_failed_metrics(scene_entity_id, "scene_removed_while_loading")
		return PromiseUtils.resolved(false)

	# Report that this scene's metadata/content has been fetched
	Global.scene_runner.report_scene_fetched(scene_entity_id)

	var scene_in_dict = loaded_scenes[scene_entity_id]
	_on_try_spawn_scene(scene_in_dict, local_main_js_path, local_main_crdt_path)
	return PromiseUtils.resolved(true)


## Sends metrics when the scene load fails
func send_scene_failed_metrics(
	scene_entity_id: String, error_str: String, error_message: String = ""
) -> void:
	# LOADING_END (Failed) metric
	var error_data = {
		"scene_id": scene_entity_id,
		"position": "%d,%d" % [current_position.x, current_position.y],
		"status": "Failed",
		"error": error_str
	}
	if error_message != "":
		error_data["error_message"] = error_message
	Global.metrics.track_screen_viewed("LOADING_END", JSON.stringify(error_data))


func _on_try_spawn_scene(
	scene_item: SceneItem, local_main_js_path: String, local_main_crdt_path: String
):
	# Between Explorer teardown (sign-out / return-to-discover / realm change)
	# and the next explorer._ready() there is nothing to spawn into — a
	# cache-hot load resolving in that window used to reach start_scene() with
	# a freed base_ui (GODOT-EXPLORER-1DY / -1E0). Drop the entry so the
	# regular position scan re-fetches it once the Explorer is back.
	if not is_instance_valid(Global.get_explorer()):
		printerr("Skipping scene spawn, no explorer: ", scene_item.id)
		loaded_scenes.erase(scene_item.id)
		return false

	if not local_main_js_path.is_empty() and not FileAccess.file_exists(local_main_js_path):
		printerr("Couldn't get main.js file:", local_main_js_path)
		local_main_js_path = ""

	if not local_main_crdt_path.is_empty() and not FileAccess.file_exists(local_main_crdt_path):
		printerr("Couldn't get main.crdt file:", local_main_crdt_path)
		local_main_crdt_path = ""

	if local_main_crdt_path.is_empty() and local_main_js_path.is_empty():
		printerr("Couldn't spawn the scene (no js/crdt):", scene_item.id)
		return false

	var enable_js_inspector: bool = false
	if Global.has_javascript_debugger and _debugging_js_scene_id == scene_item.id:
		enable_js_inspector = true
	# Auto-attach inspector for the scene whose title matches the
	# --inspect-scene-title CLI flag or `inspect-scene-title=<title>` deeplink
	# param. Lets `launch_devices.sh --param inspect-scene-title="Genesis Plaza"`
	# pick the right isolate without UI interaction.
	if Global.has_javascript_debugger:
		var target_title := _resolve_inspect_scene_title()
		if (
			not target_title.is_empty()
			and scene_item.scene_entity_definition.get_title() == target_title
		):
			enable_js_inspector = true

	var scene_number_id: int = Global.scene_runner.start_scene(
		local_main_js_path,
		local_main_crdt_path,
		scene_item.scene_entity_definition,
		enable_js_inspector
	)
	scene_item.scene_number_id = scene_number_id

	# Add base floors for this scene's parcels
	if base_floor_manager:
		base_floor_manager.add_scene_floors(scene_item.id, scene_item.parcels)

	# Regenerate floating islands after scene spawns (deferred to ensure scene is fully initialized)
	# Skip in dynamic loading mode - we use simple base floors instead
	if is_using_floating_islands() and not _use_dynamic_loading:
		_request_regenerate_floating_islands()

	return true


func reload_scene(scene_id: String, cache_cleared := false) -> void:
	if _cold_reload_in_flight or not _cold_reload_scene_id.is_empty():
		return
	var scene = loaded_scenes.get(scene_id)
	if scene != null:
		if cache_cleared:
			_cold_reload_scene_id = scene_id
		# Show the loading screen up front so killing the scene doesn't flash an empty parcel
		# before it re-loads. Skipped for preview hot-reload, which is meant to be seamless.
		# If the re-fetch fails it's still taken back down: a null definition completes the
		# loading session (report_scene_fetched), and any deeper failure is caught by the
		# loading screen's own watchdog (Timer_CheckProgressTimeout: inactivity / max-time
		# -> timeout modal + hide), which starts when enable_loading_screen is shown.
		if not _is_hot_reloading:
			var explorer = Global.get_explorer()
			if is_instance_valid(explorer):
				explorer.loading_ui.enable_loading_screen("", "on_reload")
		var scene_number_id: int = scene.scene_number_id
		if scene_number_id != -1:
			Global.scene_runner.kill_scene(scene_number_id)
			if base_floor_manager:
				base_floor_manager.remove_scene_floors(scene_id)

		if not cache_cleared:
			var mapping: DclContentMappingAndUrl = (
				scene.scene_entity_definition.get_content_mapping()
			)
			for file_path in mapping.get_files():
				Global.content_provider.purge_file(mapping.get_hash(file_path))

		loaded_scenes.erase(scene_id)
		scene_entity_coordinator.reload_scene_data(scene_id)
		_is_reloading = true


func get_cold_reload_scene() -> SceneItem:
	var explorer := Global.get_explorer()
	if (
		_cold_reload_in_flight
		or _is_reloading
		or not is_instance_valid(explorer)
		or explorer.loading_ui.visible
		or Global.scene_runner.has_active_loading_session()
	):
		return null

	# Preview servers also serve remote parcels. Launch flags and deeplinks outlive
	# navigation, so check the current realm's advertised local parcels.
	var config: Dictionary = Global.realm.realm_about.get("configurations", {})
	var parcel := "%d,%d" % [current_position.x, current_position.y]
	if not config.get("localSceneParcels", []).has(parcel):
		return null
	var scene := get_current_scene_data()
	if scene == null or scene.is_global or scene.scene_number_id == -1:
		return null
	return scene


func async_clean_cache_and_reload() -> void:
	var scene := get_cold_reload_scene()
	if scene == null:
		return
	_cold_reload_in_flight = true
	var cleared := await _async_clear_preview_cache(scene)
	_cold_reload_in_flight = false

	# Keep the scene alive until clearing succeeds. Navigation (even back to the
	# same entity ID) replaces the SceneItem while the disk operation is pending.
	if get_cold_reload_scene() != scene:
		return
	if not cleared:
		NotificationsManager.show_system_toast(
			tr("SETTINGS_CACHE_CLEAR_FAILED"),
			tr("COMMON_SOMETHING_WENT_WRONG_RETRY"),
			"system",
			"alert"
		)
		return
	Global.get_explorer().hide_menu()
	reload_scene(scene.id, true)


func _async_clear_preview_cache(scene: SceneItem) -> bool:
	# Clearing the promise map doesn't cancel downloads. A late writer can restore
	# the old bytes under the same path-derived preview hash after the unlink.
	var mapping := scene.scene_entity_definition.get_content_mapping()
	var deadline := Time.get_ticks_msec() + CACHE_DRAIN_TIMEOUT_MS
	while Global.content_provider.has_pending_scene_content(mapping):
		if Time.get_ticks_msec() >= deadline:
			return false
		await get_tree().create_timer(0.1).timeout
		if get_current_scene_data() != scene:
			return false
	var result = await PromiseUtils.async_awaiter(Global.content_provider.clear_cache_folder())
	return not result is PromiseError


func set_preview_url(url: String) -> void:
	_preview_ws.set_url(url)


func _on_preview_scene_update(scene_id: String) -> void:
	if (
		_cold_reload_in_flight
		or not _cold_reload_scene_id.is_empty()
		or not loaded_scenes.has(scene_id)
	):
		return
	_is_hot_reloading = true
	reload_scene(scene_id)


## A single .glb changed on the preview server. Swaps just that model in place,
## so the rest of the scene keeps its state.
##
## Falls back to a full (loading-screen-free) reload whenever the swap can't be
## done precisely: unknown scene, non-swappable file, or no container using that
## src.
##
## Only .glb is swapped, even though the server reports .gltf too. A .glb embeds
## its buffers and textures; a .gltf is JSON pointing at sibling .bin/texture
## files that the importer resolves through the scene's content mapping. Those
## siblings are not models, so they get no updateModel of their own, and the
## server's shared debounce usually drops their events entirely — leaving the
## mapping without them. Swapping the .gltf alone then either fails outright
## ("There are some missing dependencies in the gltf") or, when the new model
## reuses the old filenames, rebuilds it from stale cached buffers. Only the full
## reload refetches the scene definition, which is what repopulates the mapping.
##
## `_hash` is unused on purpose — see the comment below.
func async_on_preview_model_update(
	scene_id: String, src: String, _hash: String, removed: bool
) -> void:
	if _cold_reload_in_flight or not _cold_reload_scene_id.is_empty():
		return
	var scene = loaded_scenes.get(scene_id)
	var lower_src := src.to_lower()

	if scene == null or not lower_src.ends_with(".glb"):
		_on_preview_scene_update(scene_id)
		return

	var scene_number_id: int = scene.scene_number_id
	var containers := _find_gltf_containers(scene_number_id, lower_src)
	if containers.is_empty():
		# The file isn't in use by any live container — it may be referenced by a
		# component that hasn't loaded yet, so let the full reload pick it up.
		_on_preview_scene_update(scene_id)
		return

	# `_hash` from the message is deliberately NOT written into the content mapping.
	# Both sides derive hashes from the file path, but from *different* paths: the
	# file watcher hashes the project-relative path, while the scene definition
	# hashes the absolute one. They never match, and adopting the message's hash
	# would point the container at an unrelated cache entry. Since a path-derived
	# hash cannot change when the contents do, the mapping is already correct for
	# an edit — only a deletion has to touch it.
	var mapping := Global.scene_runner.get_scene_content_mapping(scene_number_id)
	var old_hash := mapping.get_hash(lower_src)

	if not removed and old_hash.is_empty():
		var removed_at: int = _recently_removed_models.get(lower_src, -1)
		if removed_at >= 0 and Time.get_ticks_msec() - removed_at < REMOVED_MODEL_GRACE_MS:
			# The delete's own trailing change event — the file is still gone, so
			# there is nothing to reload.
			return

		# The file is back after a delete dropped its mapping entry, and the entry
		# cannot be rebuilt here: the hash comes from the absolute path plus a
		# machine id that only the server knows. A full reload refetches the scene
		# definition, which brings the entry back with the right hash.
		_recently_removed_models.erase(lower_src)
		_on_preview_scene_update(scene_id)
		return

	if removed:
		if not Global.scene_runner.update_scene_content_entry(scene_number_id, lower_src, ""):
			_on_preview_scene_update(scene_id)
			return
		_recently_removed_models[lower_src] = Time.get_ticks_msec()
	else:
		_recently_removed_models.erase(lower_src)

	# Same reason the hash is stable: every cache layer keyed by it now holds
	# stale bytes and must be dropped unconditionally. Awaited, because the
	# re-request below would otherwise race the (async) delete and re-import the
	# file we just evicted.
	if not old_hash.is_empty():
		await PromiseUtils.async_awaiter(Global.content_provider.purge_file(old_hash))

	for container in containers:
		if is_instance_valid(container):
			container.force_reload_gltf()


## Live DclGltfContainer nodes in `scene_number_id` whose source is `lower_src`.
## Scene roots are children of the scene runner, so the walk starts there.
func _find_gltf_containers(scene_number_id: int, lower_src: String) -> Array:
	var found: Array = []
	var stack: Array = [Global.scene_runner]
	while not stack.is_empty():
		var node: Node = stack.pop_back()
		if (
			node.is_class("DclGltfContainer")
			and node.dcl_scene_id == scene_number_id
			and node.dcl_gltf_src.to_lower() == lower_src
		):
			found.append(node)
		for child in node.get_children():
			stack.append(child)
	return found


func set_debugging_js_scene_id(id: String) -> void:
	_debugging_js_scene_id = id


## Pull the inspector target title from CLI flag or deeplink param.
## Deeplink wins when both are set (deeplink is the more dynamic source —
## benchmark runs override per-session).
func _resolve_inspect_scene_title() -> String:
	if Global.deep_link_obj != null:
		var v: String = Global.deep_link_obj.params.get("inspect-scene-title", "")
		if not v.is_empty():
			return v
	return Global.cli.inspect_scene_title


func _calculate_parcel_adjacency(
	x: int,
	z: int,
	bounds_min_x: int,
	bounds_max_x: int,
	bounds_min_z: int,
	bounds_max_z: int,
	loaded_parcels: Dictionary
) -> CornerConfiguration:
	var config = CornerConfiguration.new()

	# Helper to determine the state of an adjacent parcel
	var get_parcel_state = func(px: int, pz: int) -> CornerConfiguration.ParcelState:
		# Out of bounds
		if px < bounds_min_x or px > bounds_max_x or pz < bounds_min_z or pz > bounds_max_z:
			return CornerConfiguration.ParcelState.NOTHING
		# Loaded scene
		if loaded_parcels.has(Vector2i(px, pz)):
			return CornerConfiguration.ParcelState.LOADED
		# Empty parcel
		return CornerConfiguration.ParcelState.EMPTY

	# Check all 8 adjacent positions
	config.north = get_parcel_state.call(x, z + 1)
	config.south = get_parcel_state.call(x, z - 1)
	config.east = get_parcel_state.call(x + 1, z)
	config.west = get_parcel_state.call(x - 1, z)
	config.northwest = get_parcel_state.call(x - 1, z + 1)
	config.northeast = get_parcel_state.call(x + 1, z + 1)
	config.southwest = get_parcel_state.call(x - 1, z - 1)
	config.southeast = get_parcel_state.call(x + 1, z - 1)

	return config
