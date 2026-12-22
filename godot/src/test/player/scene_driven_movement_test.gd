extends RefCounted

# What the avatar shows for the clips of a movement scene (SceneDrivenMovement.resolve_state).

const GROUND := Vector3.ZERO

var suite_name := "player_scene_driven"
var method_name := "test_clips_map_to_avatar_state"
var errors: Array[String] = []
var execution_time_seconds := 0.0


func run() -> bool:
	var start := Time.get_ticks_usec()
	var ok := true

	ok = _expect("Idle", GROUND, true, 0, {"gait": 0, "grounded": true}) and ok
	ok = _expect("Jog", Vector3(0, 0, -8), true, 0, {"gait": 2, "speed": 8.0}) and ok
	ok = _expect("Run", Vector3(0, 0, -10), true, 0, {"gait": 3}) and ok
	# Against a wall the scene may keep the gait's clip: the feet stop anyway.
	ok = _expect("Run", GROUND, true, 0, {"gait": 0}) and ok

	# The clip decides, not the ground the engine finds: a jump leaves it in its first frame.
	var takeoff := {"grounded": false, "rise": true, "fall": false, "jump_count": 1}
	ok = _expect("Jump_Start", Vector3(0, 8, 0), true, 0, takeoff) and ok
	var ledge := {"grounded": false, "fall": true, "jump_count": 0}
	ok = _expect("Jump_Start", Vector3(0, -1, 0), false, 0, ledge) and ok
	ok = _expect("Jump_Mid", Vector3(0, -1, 0), false, 1, {"jump_count": 1}) and ok
	var second := {"jump_count": 2, "rise": true, "glide_state": Player.GLIDE_CLOSED}
	ok = _expect("DoubleJump_Jog_Right", Vector3(0, 8, 0), false, 1, second) and ok
	# A fall keeps the jumps made before it, so it does not replay the double jump.
	var falling := {"fall": true, "fall_fast": true, "jump_count": 2, "long_fall": false}
	ok = _expect("Jog_Jump_Fall_Loop", Vector3(0, -6, 0), false, 2, falling) and ok
	ok = _expect("Long_Fall_Loop", Vector3(0, -20, 0), false, 0, {"long_fall": true}) and ok
	ok = _expect("Jog_Jump_End", Vector3(0, 0, -8), true, 2, {"jump_count": 0}) and ok

	# A glide goes down without falling.
	var opening := {"glide_state": Player.GLIDE_OPENING, "fall": false}
	ok = _expect("Gliding_AvatarStartRig", Vector3(0, -1, 0), false, 2, opening) and ok
	var gliding := {"glide_state": Player.GLIDE_GLIDING, "fall": false, "grounded": false}
	ok = _expect("Gliding_AvatarForwardRig", Vector3(0, -1, -6), false, 2, gliding) and ok
	var closing := {"glide_state": Player.GLIDE_CLOSING, "grounded": true}
	ok = _expect("Gliding_Jog_Jump_EndRig", GROUND, true, 2, closing) and ok
	ok = _expect("Hard_Landing_Loop", GROUND, true, 0, {"stunned": true}) and ok

	# Clips of the scene's own, or none: speed and ground decide.
	ok = _expect("Backflip", Vector3(0, 0, -2), true, 0, {"gait": 1, "grounded": true}) and ok
	ok = _expect("", Vector3(5, 0, 0), true, 0, {"gait": 2}) and ok
	ok = _expect("", Vector3(0, -5, 0), false, 1, {"fall": true, "grounded": false}) and ok

	execution_time_seconds = (Time.get_ticks_usec() - start) / 1_000_000.0
	return ok


func _expect(
	clip: String, velocity: Vector3, on_ground: bool, jumps: int, expected: Dictionary
) -> bool:
	var entry: Array = SceneDrivenMovement.CLIPS.get(clip, SceneDrivenMovement.NO_CLIP)
	var state := SceneDrivenMovement.resolve_state(clip, entry, velocity, on_ground, jumps)
	var ok := true
	for key in expected:
		if state[key] != expected[key]:
			errors.append("%s: %s is %s, expected %s" % [clip, key, state[key], expected[key]])
			ok = false
	return ok
