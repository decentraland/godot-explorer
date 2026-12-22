extends RefCounted

# A deeplink turns the movement scene on in testing builds only: on production, a link from
# anyone would pick code that drives the player.

var suite_name := "player_movement_deep_link"
var method_name := "test_only_testing_builds_accept_the_link"
var errors: Array[String] = []
var execution_time_seconds := 0.0


func run() -> bool:
	var start := Time.get_ticks_usec()
	var link := {"movement-scene": "some.dcl.eth"}
	for build in [[false, "some.dcl.eth"], [true, ""]]:
		var value := FeatureFlags.movement_link_param(link, "movement-scene", build[0])
		_expect("link with production %s" % build[0], value, build[1])
	# and the build that runs the test applies its own side
	var accepted := not Global.is_production()
	var saved: DclParseDeepLink = Global.deep_link_obj
	var flags := FeatureFlags.new()
	Global.deep_link_obj = DclParseDeepLink.parse_decentraland_link(
		"decentraland://open?avatar-movement=true&movement-scene=some.dcl.eth"
	)
	var params: Dictionary = Global.deep_link_obj.params
	_expect("link parsed", params.get("movement-scene", ""), "some.dcl.eth")
	_expect("avatar-movement", flags.is_avatar_movement_enabled(), accepted)
	_expect("movement-scene", flags.get_movement_scene(), "some.dcl.eth" if accepted else "")
	Global.deep_link_obj = saved
	flags.free()
	execution_time_seconds = (Time.get_ticks_usec() - start) / 1_000_000.0
	return errors.is_empty()


func _expect(label: String, value: Variant, expected: Variant) -> void:
	if value != expected:
		errors.append("%s is %s, expected %s" % [label, value, expected])
