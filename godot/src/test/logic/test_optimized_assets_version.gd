extends Node

# The bucket version `optimized-assets-version` saves for the next launch: it moves only when
# the served flags say so, and never to a version this build can't load.
#
# Runs as a scene, not --script: FeatureFlags reaches Global, see test_destination.gd.
#
# Run headless:
#   .bin/godot/godot4_bin --headless --path godot \
#     res://src/test/logic/test_optimized_assets_version.tscn --quit

const EXPECTED_CHECKS := 7
const FLAG := FeatureFlags.FLAG_OPTIMIZED_ASSETS_VERSION

var _failures: Array[String] = []
var _checks: int = 0


func _ready() -> void:
	_expect_next({}, "v7", "v7", "a failed fetch keeps v7")
	_expect_next({"pulse": true}, "v6", "v6", "an absent flag stays on v6")
	_expect_next({"pulse": true}, "v7", "v6", "removing the flag goes back to v6")
	_expect_next({FLAG: "v7"}, "v6", "v7", "v7 served")
	_expect_next({FLAG: "v6"}, "v7", "v6", "v6 served")
	_expect_next({FLAG: "v8"}, "v7", "v7", "an unknown version keeps v7")
	_expect_next({FLAG: "https://example.com"}, "v6", "v6", "a URL is not a version")
	_finish()


func _expect_next(payload: Dictionary, current: String, expected: String, label: String) -> void:
	# Never enters the tree, so nothing is fetched or saved.
	var flags := FeatureFlags.new()
	flags._flags = payload
	var actual := flags.next_optimized_assets_version(current)
	flags.free()
	_checks += 1
	if actual != expected:
		_failures.append("%s: expected %s, got %s" % [label, expected, actual])


func _finish() -> void:
	if _checks != EXPECTED_CHECKS:
		_failures.append("ran %d checks, expected %d" % [_checks, EXPECTED_CHECKS])
	if _failures.is_empty():
		print("[test_optimized_assets_version] PASS")
		get_tree().quit(0)
		return
	for failure in _failures:
		printerr("[test_optimized_assets_version] FAIL: ", failure)
	get_tree().quit(1)
