class_name MovementSceneLoader
extends Node

# Turns AvatarMovement on by feature flag and runs the global scene that moves the player with it
# by default (the movement scene). Without that scene, or if it dies, player.gd keeps the control.

var _loading := false


func _ready() -> void:
	_async_apply()
	Global.feature_flags.flags_loaded.connect(_async_apply)
	Global.deep_link_router.deep_link_received.connect(_async_apply)
	# A new session starts without global scenes, so every realm asks for it again.
	Global.realm.realm_changed.connect(_async_apply)


func _async_apply() -> void:
	var enabled := Global.feature_flags.is_avatar_movement_enabled()
	Global.scene_runner.set_avatar_movement_enabled(enabled)
	var world := Global.feature_flags.get_movement_scene()
	if not enabled or world.is_empty() or _loading or Global.realm.realm_about.is_empty():
		return
	_loading = true
	var urn := await _async_scene_urn(world)
	_loading = false
	var portables: PortableExperienceController = Global.portable_experience_controller
	if Realm.parse_urn(urn) != null and not portables.desired_portable_experiences.has(urn):
		portables.async_spawn_portable_experience(urn)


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
