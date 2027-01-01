extends Node

# The version `optimized-assets-version` saves for the next launch: any whole number the flags
# serve, 6 without one, and no change when the flags could not be fetched.
#
# Runs as a scene, not --script: FeatureFlags reaches Global, see test_destination.gd.
#
# Run headless:
#   .bin/godot/godot4_bin --headless --path godot \
#     res://src/test/logic/test_optimized_assets_version.tscn --quit

const EXPECTED_CHECKS := 9
const FLAG := FeatureFlags.FLAG_OPTIMIZED_ASSETS_VERSION

var _failures: Array[String] = []
var _checks: int = 0


func _ready() -> void:
	_expect_next({}, 7, 7, "a failed fetch keeps v7")
	_expect_next({"pulse": true}, 6, 6, "an absent flag stays on v6")
	_expect_next({"pulse": true}, 7, 6, "removing the flag goes back to v6")
	# JSON numbers arrive as floats.
	_expect_next({FLAG: 7.0}, 6, 7, "7 served")
	_expect_next({FLAG: 8.0}, 7, 8, "8 served")
	_expect_next({FLAG: 6.0}, 7, 6, "6 served")
	_expect_next({FLAG: 0.0}, 7, 6, "0 is not a version")
	_expect_next({FLAG: 7.5}, 7, 6, "7.5 is not a version")
	_expect_next({FLAG: "https://example.com"}, 7, 6, "a text is not a version")
	_finish()


func _expect_next(payload: Dictionary, current: int, expected: int, label: String) -> void:
	# Never enters the tree, so nothing is fetched or saved.
	var flags := FeatureFlags.new()
	flags._flags = payload
	var actual := flags.next_optimized_assets_version(current)
	flags.free()
	_checks += 1
	if actual != expected:
		_failures.append("%s: expected %d, got %d" % [label, expected, actual])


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
