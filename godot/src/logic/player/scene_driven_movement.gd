class_name SceneDrivenMovement
extends RefCounted

# Shows on the player's avatar the movement that a scene controls (AvatarMovement).
# SceneManager moves the body; this turns the clip the scene names into the flags the native
# controller would set, so the AnimationTree, the glider, the sounds and remote peers work alike.

# Speeds (m/s) that part the gaits when the scene names no known clip.
const STILL_SPEED := 0.1
const WALK_MAX_SPEED := 3.0
const JOG_MAX_SPEED := 9.0

const NO_CLIP := [0.0, -1, false, 0, 0, false]
# The movement scene's clips, by file name: length (s), gait (0 idle, 1 walk, 2 jog, 3 run),
# on the ground, jumps since the ground, glide state, stunned.
const CLIPS := {
	"Idle": [2.0, 0, true, 0, 0, false],
	"Walk": [1.0, 1, true, 0, 0, false],
	"Jog": [0.6666667, 2, true, 0, 0, false],
	"Run": [0.5333333, 3, true, 0, 0, false],
	"Jump_Start": [0.2, 1, false, 1, 0, false],
	"Jump_Mid": [0.4333333, 1, false, 1, 0, false],
	"Jump_Fall_Loop": [0.6666667, 1, false, 0, 0, false],
	"Idle_Jump_End": [0.2666667, 0, true, 0, 0, false],
	"Jog_Jump_Start": [0.2333333, 2, false, 1, 0, false],
	"Jog_Jump_Mid": [0.4, 2, false, 1, 0, false],
	"Jog_Jump_Fall_Loop": [0.6666667, 2, false, 0, 0, false],
	"Jog_Jump_End": [0.4, 2, true, 0, 0, false],
	"Run_Jump_Start": [0.2333333, 3, false, 1, 0, false],
	"Run_Jump_Mid": [0.4, 3, false, 1, 0, false],
	"Run_Jump_Fall_Loop": [0.6666667, 3, false, 0, 0, false],
	"Run_Jump_End": [0.3666667, 3, true, 0, 0, false],
	"Long_Fall_Loop": [0.8, 0, false, 0, 0, false],
	"Slide": [0.6666667, 0, false, 0, 0, false],
	"Hard_Landing_Enter": [0.5, 0, true, 0, 0, true],
	"Hard_Landing_Loop": [1.9666667, 0, true, 0, 0, true],
	"Hard_Landing_Exit": [0.4166667, 0, true, 0, 0, false],
	"DoubleJump_Base": [0.6833333, 0, false, 2, 0, false],
	"DoubleJump_Base_Right": [0.6333333, 0, false, 2, 0, false],
	"DoubleJump_Jog": [0.6833333, 2, false, 2, 0, false],
	"DoubleJump_Jog_Right": [0.6333333, 2, false, 2, 0, false],
	"DoubleJump_Run": [0.6833333, 3, false, 2, 0, false],
	"DoubleJump_Run_Right": [0.6333333, 3, false, 2, 0, false],
	"Gliding_AvatarStartRig": [1.1333333, 0, false, 2, 1, false],
	"Gliding_AvatarIdleRig": [3.9666667, 0, false, 2, 2, false],
	"Gliding_AvatarForwardRig": [3.9666667, 2, false, 2, 2, false],
	"Gliding_AvatarEndRig": [0.2666667, 0, false, 0, 3, false],
	"Gliding_Idle_Jump_EndRig": [0.2666667, 0, true, 0, 3, false],
	"Gliding_Jog_Jump_EndRig": [0.4, 2, true, 0, 3, false],
	"Gliding_Run_Jump_EndRig": [0.3666667, 3, true, 0, 3, false],
}

# True while a scene moves the player and the native controller stands aside.
var active := false

var _player: Player
var _clip_src := ""
var _clip: Array = NO_CLIP


func _init(player: Player) -> void:
	_player = player
	Global.scene_runner.player_moved_by_scene.connect(_on_player_moved_by_scene)


# What the avatar shows for a clip: gait, rise, fall, fall_fast, long_fall, grounded, jump_count,
# glide_state and stunned. `last_jump_count` holds through a fall, whose clips name no jump.
static func resolve_state(
	clip_name: String, clip: Array, velocity: Vector3, on_ground: bool, last_jump_count: int
) -> Dictionary:
	var known: bool = clip[1] >= 0
	var speed := Vector2(velocity.x, velocity.z).length()
	var grounded: bool = clip[2] if known else on_ground
	var glide: int = clip[4]
	var gliding := glide == Player.GLIDE_OPENING or glide == Player.GLIDE_GLIDING
	var free_flight := not grounded and not gliding
	var jumps: int = clip[3]
	if jumps == 1 and velocity.y <= 0.0:
		# The jump clips also open a fall from a ledge.
		jumps = 0
	if not grounded:
		jumps = maxi(jumps, last_jump_count)

	var gait: int = clip[1] if known else _gait_of_speed(speed)
	if grounded and speed < STILL_SPEED:
		gait = 0

	return {
		"gait": gait,
		"speed": speed,
		"rise": free_flight and velocity.y > 0.3,
		"fall": free_flight and velocity.y < -0.3,
		"fall_fast": free_flight and velocity.y < -Player.FALL_ANIM_SPEED,
		"long_fall": free_flight and clip_name == "Long_Fall_Loop",
		"grounded": grounded,
		"jump_count": jumps,
		"glide_state": glide,
		"stunned": clip[5],
	}


static func _gait_of_speed(speed: float) -> int:
	if speed < STILL_SPEED:
		return 0
	if speed <= WALK_MAX_SPEED:
		return 1
	return 2 if speed <= JOG_MAX_SPEED else 3


func _on_player_moved_by_scene(movement: DclPlayerMovement) -> void:
	if not is_instance_valid(_player):
		return
	if not movement.driven:
		active = false
		_clip_src = ""
		_player.resume_native_movement(movement.velocity)
		return

	active = true
	movement.world_focused = Global.explorer_has_focus()
	if movement.animation_src != _clip_src:
		_clip_src = movement.animation_src
		_clip = CLIPS.get(_clip_src.get_file().get_basename(), NO_CLIP)
		movement.animation_duration = _clip[0]

	var state := resolve_state(
		_clip_src.get_file().get_basename(),
		_clip,
		movement.velocity,
		movement.grounded,
		_player.jump_count
	)
	_player.follow_scene_movement(movement.velocity, state, movement.delta)
	_show(state)

	var emotes: AvatarEmoteController = _player.avatar.emote_controller
	movement.animation_held = emotes.playing_single or emotes.playing_mixed
	if movement.animation_held and not movement.animation_idle:
		emotes.stop_emote()


func _show(state: Dictionary) -> void:
	var avatar: Avatar = _player.avatar
	avatar.walk = state["gait"] == 1
	avatar.jog = state["gait"] == 2
	avatar.run = state["gait"] == 3
	avatar.movement_speed = state["speed"]
	avatar.rise = state["rise"]
	avatar.fall = state["fall"]
	avatar.fall_fast = state["fall_fast"]
	avatar.long_fall = state["long_fall"]
	avatar.land = state["grounded"]
	avatar.is_grounded = state["grounded"]
	avatar.jump_count = state["jump_count"]
	avatar.glide_state = state["glide_state"]
	avatar.stunned = state["stunned"]
