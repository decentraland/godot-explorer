extends RefCounted

# A teleport and a realm change forget the scenes of the place that is left. A global scene goes on
# running, so it has to stay listed: otherwise the next load starts a second copy of it.

var suite_name := "scene_fetcher"
var method_name := "test_a_running_global_scene_stays_listed"
var errors: Array[String] = []
var execution_time_seconds := 0.0


func run() -> bool:
	var start := Time.get_ticks_usec()
	var fetcher := SceneFetcher.new()
	_add(fetcher, "parcel", false, 1)
	_add(fetcher, "parcel_loading", false, -1)
	_add(fetcher, "global", true, 2)
	_add(fetcher, "global_loading", true, -1)
	fetcher._forget_all_but_running_globals()
	if fetcher.loaded_scenes.keys() != ["global"]:
		errors.append("left on the list: %s" % [fetcher.loaded_scenes.keys()])
	fetcher.free()
	execution_time_seconds = (Time.get_ticks_usec() - start) / 1_000_000.0
	return errors.is_empty()


func _add(fetcher: SceneFetcher, id: String, is_global: bool, scene_number_id: int) -> void:
	var scene := SceneFetcher.SceneItem.new()
	scene.id = id
	scene.is_global = is_global
	scene.scene_number_id = scene_number_id
	fetcher.loaded_scenes[id] = scene
