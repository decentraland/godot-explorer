extends Node

const DEFAULT_TRANSITION_TIME = 0.35  # in seconds
const DEFAULT_VIRTUAL_CAMERA_FOV = 60.0
const PERSISTANT_CAMERA := preload("res://src/helpers_components/persistant_camera.tscn")
## Runs after the camera clamp (-20) and before the scene manager's kick
## (lib/src/scene_runner/frame_sync.rs, SCENE_MANAGER_KICK_PROCESS_PRIORITY = -5)
## so a virtual-camera blend is final when the scenes receive the camera pose.
const PROCESS_PRIORITY := -10

var global_virtual_camera_transform: Transform3D
var last_virtual_camera_entity_node = null
var last_camera_reached = true
var transition_start_transform: Transform3D
var transition_start_fov: float = DEFAULT_VIRTUAL_CAMERA_FOV
var transition_time_counter: float = 0.0

@onready var global_virtual_camera = PERSISTANT_CAMERA.instantiate()


func _ready():
	process_priority = PROCESS_PRIORITY
	add_child(global_virtual_camera)
	global_virtual_camera.clear_current()
	global_virtual_camera.cull_mask = 0x7fff

	# A scene always starts non-cinematic. Reset the cinematic/virtual-camera state
	# whenever the current parcel scene changes so the latch can't survive a teleport
	# (mirrors how Rust resets input modifiers/skybox time on the same event).
	if is_instance_valid(Global.scene_runner):
		Global.scene_runner.on_change_scene_id.connect(_on_parcel_scene_changed)


# in the process fn, this node has the responsibility of transitioning the camera between player one and virtual one
#  virtuals can change between scenes or in the same scene, computed as desired_target
#  desired_target can be removed from the scene tree, so global_virtual_camera could be orphan at this point
func _process(delta: float) -> void:
	# If the virtual camera was freed (e.g. scene exited while reparented to an entity node), reinitialize it
	if not is_instance_valid(global_virtual_camera):
		global_virtual_camera = (PERSISTANT_CAMERA.instantiate())
		add_child(global_virtual_camera)
		global_virtual_camera.clear_current()
		global_virtual_camera.cull_mask = 0x7fff
		last_virtual_camera_entity_node = null
		last_camera_reached = true

	# If the last tracked entity was freed, reset so the comparison below doesn't misfire
	if not is_instance_valid(last_virtual_camera_entity_node):
		last_virtual_camera_entity_node = null

	var current_scene_id = Global.scene_runner.get_current_parcel_scene_id()
	var scene_virtual_camera = Global.scene_runner.get_scene_virtual_camera(current_scene_id)

	var desired_target = null
	var look_at_entity_node: Node3D = null
	var transition_speed: float = 0.0
	var transition_time: float = 0.0
	var target_fov: float

	if is_instance_valid(scene_virtual_camera) and scene_virtual_camera.entity_id > 0:
		desired_target = Global.scene_runner.get_scene_entity_node_or_null_3d(
			current_scene_id, scene_virtual_camera.entity_id
		)

		if scene_virtual_camera.look_at_entity_id > 0:
			if scene_virtual_camera.look_at_entity_id == 1:
				look_at_entity_node = Global.player_camera_node.get_parent_node_3d().get_parent()  # todo: it should be the feet
			else:
				look_at_entity_node = Global.scene_runner.get_scene_entity_node_or_null_3d(
					current_scene_id, scene_virtual_camera.look_at_entity_id
				)

		transition_speed = scene_virtual_camera.transition_speed
		transition_time = scene_virtual_camera.transition_time
		# Vertical in degrees, like Godot's default `keep_aspect` (KEEP_HEIGHT).
		var fov: float = scene_virtual_camera.fov
		target_fov = clampf(fov, 1.0, 179.0) if fov > 0.0 else DEFAULT_VIRTUAL_CAMERA_FOV
		Global.scene_runner.raycast_use_cursor_position = true
	else:
		transition_time = DEFAULT_TRANSITION_TIME
		target_fov = Global.player_camera_node.fov

		# Latch guard: no active scene virtual camera, yet the cursor mode is still on while
		# the transition is already marked complete (last_camera_reached). This happens when
		# a virtual-camera sub-scene is torn down within the same scene: the target entity is
		# removed and the `last_camera_reached` short-circuit below returns before the normal
		# transition-back can reset state, leaving camera rotation frozen and taps moving the
		# crosshair. raycast_use_cursor_position is only ever set true by an active scene
		# virtual camera, so seeing it true here (with no such camera) is unambiguously the
		# latch — force a clean return to the player camera. The normal smooth transition-back
		# runs with last_camera_reached == false, so this never cuts it short.
		if last_camera_reached and Global.scene_runner.raycast_use_cursor_position:
			_force_return_to_player_camera()
			return

	# if desired_target == null -> it should go to Global.player_camera_node
	#  - immediately reparent to self conserving the last global transform annotated
	#  - once is next to Global.player_camera_node, set Global.player_camera_node.make_current()

	# when desired_target == some node -> it should travel to the node
	# - starting from get_viewport().get_camera_3d().position setting globally to global_virtual_camera and making global_virtual_camera.make_current()
	# - once is next to the node, reparent the global_virtual_camera

	# always use the scene_virtual_camera.transition_speed and time (falling back to default if == 0)
	# when goes to the player (desired_target == null) use the default time

	# when desired_target != null and look_at_entity_node != null, compute the rotation (looking at)

	if desired_target != last_virtual_camera_entity_node:
		last_camera_reached = false
		if desired_target == null:
			# Going back to player camera - reparent to self conserving global transform
			if global_virtual_camera.get_parent() != self:
				global_virtual_camera.reparent(self)
			Global.set_camera_mode(Global.player_camera_node.get_camera_mode() as Global.CameraMode)
		else:
			# Switching to virtual camera - start from current viewport camera position
			var current_camera = get_viewport().get_camera_3d()
			if current_camera != global_virtual_camera and is_instance_valid(current_camera):
				global_virtual_camera.global_transform = current_camera.global_transform
				global_virtual_camera.fov = current_camera.fov

			# Make the global virtual camera current
			global_virtual_camera.make_current()
			Global.set_camera_mode(Global.CameraMode.CINEMATIC)

			# When virtual camera is active we always show the primary avatar and hide outlines.
			# Use set_hidden(false) instead of show() so AvatarModifierArea hide still applies.
			var explorer = Global.get_explorer()
			if is_instance_valid(explorer):
				explorer.player.avatar.set_hidden(false)
				explorer.player.outline_system.hide()

			# Entering tap-cursor mode: re-center both the visual crosshair and the
			# pointer raycast cursor so aim starts on the framed target (not a stale
			# tap from a previous virtual-camera session).
			_center_pointer_cursor()

		# Reset transition counter and store start transform
		transition_time_counter = 0.0
		transition_start_transform = global_virtual_camera.global_transform
		transition_start_fov = global_virtual_camera.fov
		last_virtual_camera_entity_node = desired_target
	# If desired = target, and transition_time_counter == 1.0, so we're already attached
	elif last_camera_reached:
		if desired_target != null:
			global_virtual_camera.fov = target_fov
		if is_instance_valid(look_at_entity_node):
			global_virtual_camera.look_at(look_at_entity_node.global_position)
		return

	# Determine effective transition time (fallback to default if both are 0)
	var effective_transition_time: float
	if transition_speed == 0.0 and transition_time == 0.0:
		effective_transition_time = DEFAULT_TRANSITION_TIME
		transition_time_counter = effective_transition_time
	elif transition_time > 0.0:
		effective_transition_time = transition_time
	else:
		# Calculate time from speed and distance
		var target_transform: Transform3D
		if desired_target != null:
			target_transform = desired_target.global_transform
		else:
			target_transform = Global.player_camera_node.global_transform

		var distance = transition_start_transform.origin.distance_to(target_transform.origin)
		effective_transition_time = (
			distance / transition_speed if transition_speed > 0.0 else DEFAULT_TRANSITION_TIME
		)

	# Increment time counter
	transition_time_counter += delta

	# Calculate constant-speed interpolation factor
	var t = clamp(transition_time_counter / effective_transition_time, 0.0, 1.0)
	global_virtual_camera.fov = lerpf(transition_start_fov, target_fov, t)

	# Perform smooth transition
	if desired_target == null:
		# Transitioning to player camera
		var player_camera_transform = Global.player_camera_node.global_transform
		global_virtual_camera.global_transform = transition_start_transform.interpolate_with(
			player_camera_transform, t
		)

		# Check if transition is complete - once is next to Global.player_camera_node, set Global.player_camera_node.make_current()
		if t >= 1.0:
			Global.player_camera_node.make_current()
			global_virtual_camera.clear_current()
			last_camera_reached = true
			Global.scene_runner.raycast_use_cursor_position = false

			# When coming back from virtual camera, we always show outline system and set the first/third person camera behaviour
			_restore_player_camera_visibility()
	else:
		# Transitioning to virtual camera target
		var target_transform = desired_target.global_transform

		global_virtual_camera.global_transform = transition_start_transform.interpolate_with(
			target_transform, t
		)

		# once is next to the node, reparent the global_virtual_camera
		if t >= 1.0:
			if global_virtual_camera.get_parent() != desired_target:
				global_virtual_camera.reparent(desired_target)
				global_virtual_camera.transform = Transform3D.IDENTITY
				last_camera_reached = true

		# when desired_target != null and look_at_entity_node != null, compute the rotation (looking at)
		if is_instance_valid(look_at_entity_node):
			global_virtual_camera.look_at(look_at_entity_node.global_position)


func _on_parcel_scene_changed(_scene_id: int) -> void:
	# A teleport can free the virtual camera's target entity (and the camera reparented
	# under it), latching this controller in its _process re-init branch and leaving
	# raycast_use_cursor_position / CINEMATIC stuck — which freezes camera rotation.
	# Only reset when actually latched, so normal scene crossings don't re-tween/replay
	# the camera-mode fade. If the new scene is itself cinematic, _process re-enters it
	# on the next tick (its virtual-camera component is only applied then).
	var latched := (
		Global.current_camera_mode == Global.CameraMode.CINEMATIC
		or Global.scene_runner.raycast_use_cursor_position
	)
	if latched:
		_force_return_to_player_camera()


func _force_return_to_player_camera() -> void:
	# Keep the persistent camera alive (it may be parented to a now-freed scene entity)
	# and detach it from any virtual-camera target.
	if is_instance_valid(global_virtual_camera):
		if global_virtual_camera.get_parent() != self:
			global_virtual_camera.reparent(self)
		global_virtual_camera.clear_current()
	last_virtual_camera_entity_node = null
	last_camera_reached = true
	transition_time_counter = 0.0
	Global.scene_runner.raycast_use_cursor_position = false
	Global.player_camera_node.make_current()
	Global.set_camera_mode(Global.player_camera_node.get_camera_mode() as Global.CameraMode)
	_restore_player_camera_visibility()


func _restore_player_camera_visibility() -> void:
	# When coming back from virtual camera, always show outline system and set the
	# first/third person camera behaviour.
	var explorer = Global.get_explorer()
	if is_instance_valid(explorer):
		explorer.mobile_camera_input.release_cinematic_pointer()
		explorer.player.outline_system.show()
		if explorer.player.camera.get_camera_mode() == Global.CameraMode.FIRST_PERSON:
			explorer.player.avatar.set_hidden(true)
	# Reset BOTH the visual crosshair and the raycast cursor so they can't desync
	# (reset_cursor_position alone only moves the visual, leaving cursor_position stale).
	_center_pointer_cursor()


# Center both the visual crosshair and the pointer raycast cursor. While a virtual
# camera is active the explorer uses tap-cursor raycasting (raycast_use_cursor_position),
# so the crosshair and the raycast origin are separate state that must be kept in sync.
func _center_pointer_cursor() -> void:
	var explorer = Global.get_explorer()
	if is_instance_valid(explorer):
		explorer.reset_cursor_position()
	var vp := get_viewport()
	if vp != null:
		Global.scene_runner.set_cursor_position(vp.get_visible_rect().size * 0.5)
