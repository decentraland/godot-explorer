extends Node


# Run as a scene so the test uses the real Global and scene runner. Never clear user://.
class PreviewFetcher:
	extends SceneFetcher
	var current: SceneItem

	func get_current_scene_data() -> SceneItem:
		return current


var _failures: Array[String] = []
var _checks := 0


func _ready() -> void:
	_run.call_deferred()


func _run() -> void:
	var fetcher := PreviewFetcher.new()
	var scene := SceneFetcher.SceneItem.new()
	scene.id = "local"
	scene.scene_number_id = 7
	fetcher.current_position = Vector2i(2, -3)
	fetcher.current = scene
	var local := {"configurations": {"localSceneParcels": ["2,-3"]}}
	Global.realm.realm_about = local
	_check(fetcher.get_cold_reload_scene() == null, "Discover has no Explorer")

	# Attach after entering the tree to avoid booting the full Explorer and its HUD.
	var root := Node.new()
	root.name = "explorer"
	get_tree().root.add_child(root)
	root.set_script(Explorer)
	root.set_process(false)
	root.set_physics_process(false)
	var loading := Control.new()
	root.add_child(loading)
	Global.get_explorer().loading_ui = loading
	_check(fetcher.get_cold_reload_scene() == null, "loading screen already open")
	loading.hide()
	_check(fetcher.get_cold_reload_scene() == scene, "current local parcel")

	Global.deep_link_obj.preview = "http://127.0.0.1:8000"
	Global.realm.realm_about = {"configurations": {"scenesUrn": ["world"]}}
	_check(fetcher.get_cold_reload_scene() == null, "world after preview")
	Global.realm.realm_about = {"configurations": {}}
	_check(fetcher.get_cold_reload_scene() == null, "Genesis after preview")
	Global.realm.realm_about = local
	fetcher.current_position = Vector2i.ZERO
	_check(fetcher.get_cold_reload_scene() == null, "remote parcel on preview server")
	fetcher.current_position = Vector2i(2, -3)
	fetcher.loaded_scenes[scene.id] = scene
	fetcher.current = null
	_check(fetcher.get_cold_reload_scene() == null, "no fallback to an unrelated scene")
	fetcher.current = scene
	scene.scene_number_id = -1
	_check(fetcher.get_cold_reload_scene() == null, "scene not spawned")
	scene.scene_number_id = 7
	scene.is_global = true
	_check(fetcher.get_cold_reload_scene() == null, "global scene")
	scene.is_global = false
	fetcher._cold_reload_in_flight = true
	_check(fetcher.get_cold_reload_scene() == null, "second tap during clear")
	fetcher._on_preview_scene_update(scene.id)
	_check(not fetcher._is_hot_reloading, "hot reload cannot suppress the loading screen")
	fetcher._cold_reload_in_flight = false
	_check(fetcher.get_cold_reload_scene() == scene, "retry after clear")

	Global.realm.realm_about = {}
	Global.deep_link_obj.preview = ""
	root.free()
	fetcher.scene_entity_coordinator.free()
	fetcher.get_preview_ws().free()
	fetcher.free()
	_check_narrow_storage()
	if _checks == 15 and _failures.is_empty():
		prints("[test_cold_reload_gate] PASS", _checks)
		get_tree().quit(0)
	else:
		printerr("[test_cold_reload_gate] FAIL: ", _checks, " checks: ", _failures)
		get_tree().quit(1)


func _check_narrow_storage() -> void:
	var settings := preload("res://src/ui/pages/settings/settings.tscn").instantiate()
	var action := settings.get_node("%Button_CleanCacheAndReload").get_parent().duplicate()
	var button: Button = action.get_child(0)
	var description: Label = settings.find_child("Label_CleanCacheAndReloadDescription").duplicate()
	settings.free()
	var column := VBoxContainer.new()
	column.size = Vector2(360, 300)
	add_child(column)
	column.add_child(action)
	column.add_child(description)
	var locale := TranslationServer.get_locale()
	TranslationServer.set_locale("pt_BR")
	# The headless scene runner uses --quit. Lay out again after wrapping changes the height.
	for i in 2:
		column.notification(Container.NOTIFICATION_SORT_CHILDREN)
		action.notification(Container.NOTIFICATION_SORT_CHILDREN)
	_check(button.size.x == 360, "reload action fits a narrow Storage column")
	_check(
		(
			description.get_line_count() >= 3
			and description.get_visible_line_count() == description.get_line_count()
		),
		"all lines of the cache scope are visible"
	)
	Global.set_orientation_landscape()
	column.size.x = 852
	column.notification(Container.NOTIFICATION_SORT_CHILDREN)
	action.notification(Container.NOTIFICATION_SORT_CHILDREN)
	_check(
		button.position.x == 0 and button.size.x > 360 and button.size.x < column.size.x,
		"landscape action hugs the translated text at the start of the row"
	)
	TranslationServer.set_locale(locale)
	column.free()


func _check(condition: bool, what: String) -> void:
	_checks += 1
	if not condition:
		_failures.append(what)
