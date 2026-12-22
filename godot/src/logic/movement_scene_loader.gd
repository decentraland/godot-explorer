class_name MovementSceneLoader
extends Node

# Turns AvatarMovement on by feature flag and runs the global scene that moves the player with it
# by default (the movement scene). Without that scene, or if it dies, player.gd keeps the control.

var _loading := false
# The world whose scene runs and the scene, "" for none.
var _world := ""
var _urn := ""
# Entity ids of the scenes that were replaced while they still loaded.
var _replaced: Array[String] = []


func _ready() -> void:
	_async_apply()
	Global.feature_flags.flags_loaded.connect(_async_apply)
	Global.deep_link_router.deep_link_received.connect(_async_apply)
	# A new session starts without global scenes, so every realm asks for it again.
	Global.realm.realm_changed.connect(_async_apply)
	Global.scene_runner.scene_spawned.connect(_on_scene_spawned)


func _async_apply() -> void:
	Global.scene_runner.set_avatar_movement_enabled(
		Global.feature_flags.is_avatar_movement_enabled()
	)
	if _loading or Global.realm.realm_about.is_empty():
		return
	var world := _wanted_world()
	var urn := ""
	if not world.is_empty():
		_loading = true
		urn = await _async_scene_urn(world)
		_loading = false
		if world != _wanted_world():
			_async_apply()
			return
	# A world that does not answer again keeps the scene it already gave.
	if urn.is_empty() and world == _world:
		return
	if urn != _urn:
		_unload()
	_world = world
	_urn = urn
	var portables: PortableExperienceController = Global.portable_experience_controller
	var parsed = Realm.parse_urn(urn)
	if parsed == null:
		return
	_replaced.erase(parsed.entityId)
	if not portables.desired_portable_experiences.has(urn):
		portables.async_spawn_portable_experience(urn)


func _wanted_world() -> String:
	if not Global.feature_flags.is_avatar_movement_enabled():
		return ""
	return Global.feature_flags.get_movement_scene()


# A global scene that is only taken off the list goes on running, and one that is only killed stays
# on the list and comes back.
func _unload() -> void:
	var parsed = Realm.parse_urn(_urn)
	if parsed == null:
		return
	Global.portable_experience_controller.kill_portable_experience(_urn)
	var scene: SceneFetcher.SceneItem = Global.scene_fetcher.loaded_scenes.get(parsed.entityId)
	if scene != null and scene.scene_number_id != -1:
		Global.scene_runner.kill_scene(scene.scene_number_id)
	else:
		_replaced.append(parsed.entityId)


func _on_scene_spawned(scene_id: int, entity_id: String) -> void:
	if _replaced.has(entity_id):
		_replaced.erase(entity_id)
		Global.scene_runner.kill_scene(scene_id)


# The scene of `world`, a name or a realm URL such as the preview server of a scene under
# development. Not through a Realm, which would move the player and save it as the last realm.
func _async_scene_urn(world: String) -> String:
	var url := Realm.normalize_realm_url(world) + "about"
	var promise: Promise = Global.http_requester.request_json(url, HTTPClient.METHOD_GET, "", {})
	var response = await PromiseUtils.async_awaiter(promise)
	if response is PromiseError:
		push_warning("movement scene: no answer from ", url, ": ", response.get_error())
		return ""
	var about = response.get_string_response_as_json()
	if not about is Dictionary:
		push_warning("movement scene: invalid answer from ", url)
		return ""
	var urns: Array = about.get("configurations", {}).get("scenesUrn", [])
	if urns.size() != 1:
		push_warning("movement scene: ", world, " has ", urns.size(), " scenes instead of one")
		return ""
	return urns[0]
