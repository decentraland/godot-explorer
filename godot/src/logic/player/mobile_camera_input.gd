class_name MobileCameraInput
extends Control

# Gesture adopted from scene UI (finger pressed a UI element then swiped off it).
# Kept separate from the gui_input state below so it never collides with normal
# touches handled by this catcher.
enum AdoptedMode { NONE, CAMERA, JOYSTICK }

const HORIZONTAL_SENS: float = 0.5
const VERTICAL_SENS: float = 0.5
# Pixels a free finger must travel before single-finger look engages (see
# gui_input's drag handler).
const LOOK_DEADZONE := 8.0

# --- Pinch-to-zoom recognizer (issue #2636 follow-up) ------------------------
# Roblox model: pinch belongs to the CAMERA area only — the joystick's active rect
# is movement (walk + its own second-finger look), so a touch there is never a
# pinch candidate. That alone kills the walk-left + look-right false positive (the
# walk finger simply isn't eligible).
#
# "Camera area" is a real zone, not "anywhere the UI didn't consume the touch":
# the PAIR only forms when at least one finger sits inside a box around the
# avatar's on-screen position, 30% of the screen per axis (issue #3317). Without
# that bound, a free finger anywhere plus a thumb in the idle joystick rect read as
# a pinch and zoomed the camera while walking.
#
# The spread/commit math lives in PinchGestureHelpers (unit-tested headless):
# opening or closing the fingers past COMMIT_SPREAD commits, bringing them together
# ends the gesture.

var _player: Player = null
var _chat_panel: Control = null
var _joystick: VirtualJoystick = null

# Single-finger camera look. Driven from gui_input (free touches only), so a
# finger over the joystick / a button / scene UI never looks. Independent from the
# global pinch tracking below.
var _look_index: int = -1

# True once the look finger travelled past LOOK_DEADZONE (camera actually
# rotating). Gates joystick-zone pinch candidacy: an engaged look + joystick
# touch is walk+look, not a pinch.
var _look_engaged: bool = false
# Roblox-style: a SECOND finger INSIDE the joystick's active area drives the camera
# (the thumbstick keeps only its first finger). The joystick ignores extra touches
# and its STOP filter eats them from gui_input, so this look is driven from the
# global _input where the touch is still visible.
var _js_look_index: int = -1

# Every active touch (index → position), tracked in _input. Positions live here;
# _free_touches (below) decides which are pinch-eligible.
var _touches: Dictionary = {}
# Touches that reached _on_gui_input, i.e. NOT consumed by any UI (scene UI, HUD
# panels, chat, the joystick), mapped to their PRESS position. Only these are
# pinch candidates, so a pinch over interactive UI never steals its drags; the
# press position feeds the look deadzone below. Added in gui_input, dropped on
# release.
var _free_touches: Dictionary = {}
var _pinch_active: bool = false
# Fingers that ended a pinch and have not lifted yet: excluded from candidates so a
# gesture cannot re-form from the same fingers while they come off the screen.
var _spent_pinch: Dictionary = {}
var _pinch_a: int = -1
var _pinch_b: int = -1
# Candidate start positions (seeded when the count reaches two) — the baseline the
# recognizer measures finger travel and axial spread against.
var _pinch_start_a: Vector2 = Vector2.ZERO
var _pinch_start_b: Vector2 = Vector2.ZERO
var _pinch_prev_distance: float = 0.0

# Adopted scene-UI swipe gestures, keyed by touch index → AdoptedMode. Keyed per
# finger so concurrent breakouts don't clobber each other's state.
var _adopted: Dictionary = {}

# Finger that owns the scene pointer while a virtual camera is active.
var _cinematic_finger: int = CinematicPointer.NONE


func _ready() -> void:
	if not Global.is_mobile():
		hide()
		set_process_input(false)
		return
	mouse_filter = MOUSE_FILTER_STOP
	gui_input.connect(_on_gui_input)
	_resolve_player.call_deferred()


func _resolve_player() -> void:
	var explorer := Global.get_explorer()
	if explorer:
		_player = explorer.player as Player
		_chat_panel = explorer.chat_panel
		_joystick = explorer.virtual_joystick as VirtualJoystick


# Backgrounding the app, an OS overlay or a gesture-cancel can drop the touch-release
# events, leaving stale entries that would seed a bogus finger-spread on the next pinch.
# Clear all touch state on focus loss so the next gesture starts clean. A scene pointer
# still held is released too, which the scene reads as a normal release.
func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT or what == NOTIFICATION_WM_WINDOW_FOCUS_OUT:
		release_cinematic_pointer()
		_touches.clear()
		_free_touches.clear()
		_spent_pinch.clear()
		_look_index = -1
		_look_engaged = false
		_js_look_index = -1
		if _pinch_active:
			_end_pinch()


func _exit_tree() -> void:
	release_cinematic_pointer()


func _is_chat_visible() -> bool:
	if not is_instance_valid(_chat_panel):
		var explorer := Global.get_explorer()
		if explorer:
			_chat_panel = explorer.chat_panel
	return is_instance_valid(_chat_panel) and _chat_panel.is_chat_visible()


# Global touch tracking + pinch recognition. Runs before gui_input, so it can take
# over a finger the joystick/UI would otherwise own. Only pinch-owned touches are
# consumed here (set_input_as_handled); everything else falls through untouched.
func _input(event: InputEvent) -> void:
	# Safety net: an adopted scene-UI finger is drag-captured by its control, which
	# normally forwards the release; end the gesture here too in case that control
	# was freed/hidden mid-gesture before it could (otherwise the joystick could
	# stay engaged with no finger down).
	if event is InputEventScreenTouch and not event.pressed and _adopted.has(event.index):
		_end_adopted(event.index)

	# Same safety net for the scene pointer: its owner's release ends it here, so a release
	# the control never sees cannot leave the pointer held.
	if (
		event is InputEventScreenTouch
		and CinematicPointer.frees(_cinematic_finger, event.index, event.pressed)
	):
		_set_cinematic_cursor(event.position)
		release_cinematic_pointer()

	# Releases are processed FIRST, unconditionally — a touch-up arriving during
	# cinematic/pointer mode (or before the player resolves) must never be dropped,
	# or a phantom finger lingers and a lone real finger confirms a spurious pinch.
	if event is InputEventScreenTouch and not event.pressed:
		var was_pinch_finger: bool = (
			_pinch_active and (event.index == _pinch_a or event.index == _pinch_b)
		)
		_touches.erase(event.index)
		_free_touches.erase(event.index)
		_spent_pinch.erase(event.index)
		if event.index == _look_index:
			_look_index = -1
			_look_engaged = false
		if event.index == _js_look_index:
			_js_look_index = -1
		_on_touch_count_changed()
		# Swallow a pinch finger's release so gui_input doesn't read it as a look end.
		if was_pinch_finger:
			get_viewport().set_input_as_handled()
		return

	if _player == null:
		return
	# No zoom in cinematic / pointer mode — gui_input drives the pointer there.
	if Global.scene_runner.raycast_use_cursor_position:
		return

	if event is InputEventScreenTouch:  # pressed
		_touches[event.index] = event.position
		# Deferred, not immediate: for a press landing in the joystick's active area, the
		# joystick's OWN gui_input (which updates is_pressed/touch_index for this same
		# press) runs after _input() returns, later in this same frame. Checking
		# _free_pinch_candidates() synchronously here would race it — the joystick still
		# reads as idle in the instant before it claims the touch, so lifting and
		# re-pressing the joystick thumb (or any fresh press over it) could be misread as
		# a free pinch candidate (#2979). Deferring lets the joystick settle first.
		_on_touch_count_changed.call_deferred()
	elif event is InputEventScreenDrag:
		_touches[event.index] = event.position
		if _pinch_active:
			if event.index == _pinch_a or event.index == _pinch_b:
				_update_pinch()
				get_viewport().set_input_as_handled()
			return
		# Re-seed on drag too: the free-touch set is filled by gui_input, which runs
		# AFTER _input, so a just-pressed free finger may not have been eligible on
		# its press event.
		if _pinch_a == -1 or _pinch_b == -1:
			_on_touch_count_changed()
		if _pinch_a != -1 and _pinch_b != -1:
			_try_recognize_pinch()
			if _pinch_active:
				get_viewport().set_input_as_handled()
				return
		_drive_joystick_area_look(event)


## (Re)establish the candidate pair when the touch count changes; end the pinch
# when it drops below two.
func _on_touch_count_changed() -> void:
	# Only FREE touches are pinch candidates (not the joystick, scene UI, HUD, chat).
	var cam: Array = _free_pinch_candidates()
	if cam.size() < 2:
		if _pinch_active:
			_end_pinch()
		else:
			_pinch_a = -1
			_pinch_b = -1
		return
	if not _pinch_active:
		_seed_pinch_candidate(cam)
	elif not _touches.has(_pinch_a) or not _touches.has(_pinch_b):
		# A committed pinch finger lifted but two camera-area ones remain: re-seat
		# onto the survivors so the gesture keeps going instead of stranding.
		_reseat_pinch(cam)


# Free touch indices — those seen by gui_input, so owned by no UI (not the joystick,
# scene UI, HUD or chat) — PLUS fingers inside the joystick's active rect while the
# joystick hasn't engaged movement: a horizontal pinch often anchors a thumb there
# (QA: "horizontal pinch is hard to trigger"). Excluded while the joystick is
# walking (is_pressed) or the look is already engaged, so walk + look is untouched.
# Returns the first PAIR of those with at least one finger inside the pinch zone;
# no zone (avatar not projectable) or no qualifying pair means no pinch that frame.
func _free_pinch_candidates() -> Array:
	var eligible: Array = []
	for idx in _free_touches:
		if _touches.has(idx) and not _spent_pinch.has(idx):
			eligible.append(idx)
	if _joystick and not _joystick.is_pressed and not _look_engaged:
		var js_rect := _joystick.get_active_area_global_rect()
		for idx in _touches:
			if (
				not _free_touches.has(idx)
				and not _spent_pinch.has(idx)
				and js_rect.has_point(_touches[idx])
			):
				eligible.append(idx)
	var zone := _pinch_zone()
	if zone.is_empty():
		return []
	var viewport_size: Vector2 = get_viewport_rect().size
	# The pair whose fingers sit closest to the avatar wins, so an idling joystick
	# thumb plus two free fingers resolves to the pinch on the avatar instead of
	# whichever pair the dictionary happens to hand out first.
	var best: Array = []
	var best_score: float = INF
	for a in eligible:
		for b in eligible:
			if a == b:
				continue
			if not PinchGestureHelpers.pair_has_zone_member(
				_touches[a], _touches[b], zone["center"], zone["half_size"], viewport_size
			):
				continue
			var score: float = PinchGestureHelpers.pair_score(
				_touches[a], _touches[b], zone["center"]
			)
			if score < best_score:
				best = [a, b]
				best_score = score
	return best


# Pinch zone in screen pixels: a box centred on the avatar's on-screen position,
# ZONE_HALF_FRACTION of the viewport per axis. Empty when the avatar cannot be
# projected — no camera, or it is behind the camera — which disables the pinch for
# that frame rather than widening it to the whole screen. First person keeps a
# zone (the avatar is hidden at the camera itself) centred on the screen, so
# pinching back out to third person still works.
func _pinch_zone() -> Dictionary:
	if _player == null:
		return {}
	var camera: Camera3D = get_viewport().get_camera_3d()
	if camera == null:
		return {}
	var viewport_size: Vector2 = get_viewport_rect().size
	var half_size: Vector2 = PinchGestureHelpers.zone_half_size(viewport_size)
	var mode: Global.CameraMode = _player.camera.get_camera_mode() as Global.CameraMode
	if mode == Global.CameraMode.FIRST_PERSON:
		return {"center": viewport_size * 0.5, "half_size": half_size}
	if mode != Global.CameraMode.THIRD_PERSON:
		return {}
	# The rig pivot is the point the third-person camera looks at (avatar centred on
	# screen, issue #2709), so its projection is the avatar's body on screen.
	var anchor: Vector3 = _player.mount_camera.global_position
	if camera.is_position_behind(anchor):
		return {}
	return {"center": camera.unproject_position(anchor), "half_size": half_size}


# "Fingers together" distance for this screen, shared by the closing commit and the
# gesture end.
func _end_spread() -> float:
	return PinchGestureHelpers.end_spread(get_viewport_rect().size)


func _seed_pinch_candidate(cam: Array) -> void:
	_pinch_a = cam[0]
	_pinch_b = cam[1]
	_pinch_start_a = _touches[_pinch_a]
	_pinch_start_b = _touches[_pinch_b]
	_pinch_prev_distance = PinchGestureHelpers.spread(_pinch_start_a, _pinch_start_b)
	# A second free finger means a likely pinch: stop the single-finger look NOW,
	# not at commit — otherwise the camera keeps rotating through the gesture's
	# opening frames (QA: "sometimes the pinch isn't caught and the camera moves").
	_look_index = -1
	_look_engaged = false


func _try_recognize_pinch() -> void:
	if not _touches.has(_pinch_a) or not _touches.has(_pinch_b):
		return
	var a: Vector2 = _touches[_pinch_a]
	var b: Vector2 = _touches[_pinch_b]
	# The finger spread must change past the threshold from where the pair formed.
	var start_distance: float = _pinch_start_a.distance_to(_pinch_start_b)
	var distance: float = PinchGestureHelpers.spread(a, b)
	if PinchGestureHelpers.should_commit(start_distance, distance):
		_commit_pinch(a, b)


## Drive the camera from a second finger inside the joystick's active area. Latches
## onto the first such finger (lazily, so a two-finger simultaneous touchdown still
## catches it once the joystick has claimed its primary) and looks until it lifts or
## a pinch takes over.
func _drive_joystick_area_look(event: InputEventScreenDrag) -> void:
	if _joystick == null or _player == null:
		return
	if _js_look_index == -1:
		if (
			_joystick.touch_index != -1
			and event.index != _joystick.touch_index
			and _joystick.get_active_area_global_rect().has_point(event.position)
		):
			_js_look_index = event.index
	if event.index == _js_look_index:
		_player.apply_look_delta(event.relative)


func _commit_pinch(a: Vector2, b: Vector2) -> void:
	var distance: float = PinchGestureHelpers.spread(a, b)
	var start_distance: float = _pinch_start_a.distance_to(_pinch_start_b)
	_pinch_active = true
	_pinch_prev_distance = distance
	# Both fingers are in the camera area (never the joystick's), so the walk keeps
	# running — only the free single-finger look yields to the zoom. A joystick-zone
	# finger (idle joystick) means the "walk" was really the pinch's anchor thumb:
	# cancel the joystick so its base doesn't drive the avatar mid-pinch.
	_look_index = -1
	_look_engaged = false
	_js_look_index = -1
	if _joystick and (not _free_touches.has(_pinch_a) or not _free_touches.has(_pinch_b)):
		_joystick.cancel()
	if _player:
		_player.begin_pinch_zoom()
		# The travel that committed the gesture seeds the accumulator; without it a
		# closing pinch would spend its start spread reaching the commit threshold and
		# have ~16 px less room to reach the toggle.
		_player.apply_pinch_zoom(distance - start_distance)


func _reseat_pinch(cam: Array) -> void:
	var indices: Array = cam
	if indices.size() < 2:
		return
	_pinch_a = indices[0]
	_pinch_b = indices[1]
	# A re-seated pair measures its spread from where it formed, same as a seeded one.
	_pinch_start_a = _touches[_pinch_a]
	_pinch_start_b = _touches[_pinch_b]
	_pinch_prev_distance = PinchGestureHelpers.spread(_touches[_pinch_a], _touches[_pinch_b])


func _update_pinch() -> void:
	if not _touches.has(_pinch_a) or not _touches.has(_pinch_b):
		return
	var distance: float = PinchGestureHelpers.spread(_touches[_pinch_a], _touches[_pinch_b])
	var delta: float = distance - _pinch_prev_distance
	_pinch_prev_distance = distance
	# Fingers brought together: the gesture is over. Report the net mode change and
	# drop the pair so the next pinch has to form from a fresh two-finger touchdown.
	if PinchGestureHelpers.should_end(
		_pinch_start_a.distance_to(_pinch_start_b), distance, _end_spread()
	):
		_end_pinch()
		return
	if _player and not is_zero_approx(delta):
		_player.apply_pinch_zoom(delta)


func _end_pinch() -> void:
	for idx in [_pinch_a, _pinch_b]:
		if _touches.has(idx):
			_spent_pinch[idx] = true
	_pinch_active = false
	_pinch_a = -1
	_pinch_b = -1
	# A surviving finger doesn't resume look until re-pressed (its press was
	# consumed while pinching) — cleared so the next fresh touch can look.
	_look_index = -1
	_look_engaged = false
	if _player:
		_player.end_pinch_zoom()


func _on_gui_input(event: InputEvent) -> void:
	# Chat open: a tap reaching this catcher means it wasn't consumed by the chat's
	# own controls, so close the chat instead of moving the camera.
	if _is_chat_visible() and event is InputEventScreenTouch and event.pressed:
		Global.close_chat.emit()
		accept_event()
		return
	# A tap reaching this catcher means no UI consumed it: reclaim ui_root focus so
	# movement re-enables if some control stole it without handing it back.
	if event is InputEventScreenTouch and event.pressed and not Global.explorer_has_focus():
		Global.explorer_grab_focus()
	if Global.scene_runner.raycast_use_cursor_position:
		_handle_cinematic(event)
		return
	if _player == null:
		return
	# A committed pinch consumes its fingers in _input, so they never arrive here;
	# single-finger look just tracks whichever free finger it first sees. Reaching
	# gui_input at all marks the touch FREE (no UI consumed it) → pinch-eligible.
	if event is InputEventScreenTouch:
		if event.pressed:
			_free_touches[event.index] = event.position
			if _look_index == -1:
				_look_index = event.index
			# A second free finger seeds the pinch pair immediately (kills single-
			# finger look at touchdown instead of waiting for the first drag).
			_on_touch_count_changed()
		else:
			_free_touches.erase(event.index)
			if event.index == _look_index:
				_look_index = -1
				_look_engaged = false
		accept_event()
	elif event is InputEventScreenDrag:
		if not _pinch_active and event.index == _look_index:
			# Look deadzone: the finger must travel LOOK_DEADZONE px from its press
			# point before the camera moves. An intended pinch lands the second
			# finger first (which kills the look), so the camera no longer rotates
			# through the pinch's opening gap (QA: "pinch rotates the camera").
			var press_pos: Vector2 = _free_touches.get(event.index, event.position)
			if event.position.distance_to(press_pos) > LOOK_DEADZONE:
				_look_engaged = true
				_player.apply_look_delta(event.relative)
		accept_event()


func _handle_cinematic(event: InputEvent) -> void:
	if event is InputEventScreenTouch:
		if CinematicPointer.claims(_cinematic_finger, event.pressed):
			_cinematic_finger = event.index
			_set_cinematic_cursor(event.position)
			Input.action_press("ia_pointer")
	elif event is InputEventScreenDrag and CinematicPointer.follows(_cinematic_finger, event.index):
		_set_cinematic_cursor(event.position)


func _set_cinematic_cursor(position: Vector2) -> void:
	var explorer := Global.get_explorer()
	if explorer:
		explorer.set_cursor_position(position)


func release_cinematic_pointer() -> void:
	if _cinematic_finger != CinematicPointer.NONE:
		_cinematic_finger = CinematicPointer.NONE
		Input.action_release("ia_pointer")


# --- Gesture handoff from scene UI ---------------------------------------------
# DclUiControl owns the touch (Godot drag-capture) once a finger presses an
# interactive scene-UI element. When the finger swipes off the element it forwards
# the gesture here, routed by where the finger first touched down.


## Adopt a gesture that broke out of a scene-UI element. `index` is the touch
## index; `start_position` is the original press point (decides camera vs joystick
## and seeds the joystick base); `current_position`/`relative` describe the drag at
## the breakout moment.
func adopt_touch(
	index: int, start_position: Vector2, current_position: Vector2, relative: Vector2
) -> void:
	if Global.scene_runner.raycast_use_cursor_position:
		return
	if _player == null:
		return
	if _joystick and _joystick.get_active_area_global_rect().has_point(start_position):
		_adopted[index] = AdoptedMode.JOYSTICK
		_joystick.external_begin(start_position)
		_joystick.external_update(current_position)
	else:
		_adopted[index] = AdoptedMode.CAMERA
		_player.apply_look_delta(relative)


func update_adopted_touch(index: int, position: Vector2, relative: Vector2) -> void:
	match _adopted.get(index, AdoptedMode.NONE):
		AdoptedMode.CAMERA:
			if _player:
				_player.apply_look_delta(relative)
		AdoptedMode.JOYSTICK:
			if _joystick:
				_joystick.external_update(position)


func release_adopted_touch(index: int) -> void:
	_end_adopted(index)


func _end_adopted(index: int) -> void:
	if _adopted.get(index, AdoptedMode.NONE) == AdoptedMode.JOYSTICK and _joystick:
		_joystick.external_end()
	_adopted.erase(index)
