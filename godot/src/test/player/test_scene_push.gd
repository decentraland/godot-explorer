extends SceneTree

# Unit test for the scene push model (scene_push.gd): the Unity explorer's 50 Hz legacy force and
# the physics pushes of dcl-one#4496. Runs headless:
#   .bin/godot/godot4_bin --headless --path godot \
#     --script res://src/test/player/test_scene_push.gd

const Push := preload("res://src/logic/player/scene_push.gd")

const G := 10.0

var _failures: Array[String] = []


func _initialize() -> void:
	_test_legacy_force_drifts_as_in_unity_at_any_frame_rate()
	_test_legacy_force_over_4g_holds_the_speed_within_the_bound()
	_test_without_a_force_gravity_steps_every_frame()
	_test_physics_impulse_peaks_at_the_closed_form_height()
	_test_physics_force_over_g_settles_at_its_climb_speed()
	_test_physics_force_up_to_g_leaves_a_standing_player_on_the_ground()
	_test_physics_impulse_does_not_stop_a_fall()
	_test_glider_takes_a_physics_push_back_to_its_sink_speed()
	_finish()


# Mean vertical speed over `seconds` of a legacy force on a player that hovers in the air, stepped
# at `hz`, with player.gd's gravity: 4g while rising. Between frames the speed lives in
# player.gd's velocity, a float32 Vector3.
func _legacy_hover_drift(force_y: float, hz: float, seconds: float) -> float:
	var dt := 1.0 / hz
	var clock := Push.LegacyForceClock.new()
	var velocity := Vector3.ZERO
	var y := 0.0
	for _frame in roundi(seconds * hz):
		velocity.y = clock.step(velocity.y, force_y, G, 4.0 * G, dt)
		y += velocity.y * dt
	return y / seconds


# Unity's 50 Hz drift: 30 N climbs 0.2 m/s, 11 N sinks 0.29 m/s.
func _test_legacy_force_drifts_as_in_unity_at_any_frame_rate() -> void:
	for hz: float in [30.0, 60.0, 144.0]:
		var climb := _legacy_hover_drift(30.0, hz, 20.0)
		var sink := _legacy_hover_drift(11.0, hz, 20.0)
		if absf(climb - 0.2) >= 0.02:
			_fail("30 N at %d Hz drifts %.3f m/s, expected 0.2" % [hz, climb])
		if absf(sink + 0.29) >= 0.03:
			_fail("11 N at %d Hz drifts %.3f m/s, expected -0.29" % [hz, sink])


func _test_legacy_force_over_4g_holds_the_speed_within_the_bound() -> void:
	var clock := Push.LegacyForceClock.new()
	var vy := 0.0
	for _frame in 600:
		vy = clock.step(vy, 100.0, G, 4.0 * G, 1.0 / 60.0)
	if vy != Push.MAX_PUSH_SPEED:
		_fail("a legacy force of 100 reached %.3f m/s, expected %.1f" % [vy, Push.MAX_PUSH_SPEED])


func _test_without_a_force_gravity_steps_every_frame() -> void:
	var clock := Push.LegacyForceClock.new()
	var vy := clock.step(0.0, 0.0, G, 4.0 * G, 1.0 / 60.0)
	if absf(vy + G / 60.0) > 1e-6:
		_fail("without a force one frame of gravity gave %.6f m/s" % vy)


# Peak height of a player standing on the ground when a physics impulse `impulse_y` arrives, with
# player.gd's own vertical speed: gravity g while it falls.
func _physics_impulse_peak(impulse_y: float, hz: float) -> float:
	var dt := 1.0 / hz
	var push := Push.PhysicsPush.new()
	var own := 0.0
	var y := 0.0
	var peak := 0.0
	var grounded := true
	for frame in int(10.0 * hz):
		var impulse := impulse_y if frame == 0 else 0.0
		own = push.step(impulse, 0.0, grounded, own, 0.0, G, dt)
		grounded = grounded and not push.launched
		if not grounded:
			own -= G * dt
		y += (own + push.vy) * dt
		peak = maxf(peak, y)
		if y <= 0.0 and frame > 0:
			break
	return peak


# The closed form of dv/dt = -g - v / tau while rising, from `v0`.
func _closed_form_peak(v0: float) -> float:
	var tau: float = Push.PHYSICS_RISE_FADE_TIME
	return tau * v0 - G * tau * tau * log(1.0 + v0 / (G * tau))


func _test_physics_impulse_peaks_at_the_closed_form_height() -> void:
	for v0: float in [5.0, 10.0, 20.0]:
		var expected := _closed_form_peak(v0)
		for hz: float in [30.0, 60.0, 144.0]:
			var peak := _physics_impulse_peak(v0, hz)
			if absf(peak - expected) / expected >= 0.05:
				_fail(
					(
						"%.0f m/s at %d Hz peaks at %.3f m, closed form %.3f m"
						% [v0, hz, peak, expected]
					)
				)


# Vertical speed after `seconds` of a steady physics force from standing.
func _physics_force_speed(force_y: float, hz: float, seconds: float) -> float:
	var dt := 1.0 / hz
	var push := Push.PhysicsPush.new()
	var own := 0.0
	var grounded := true
	for _frame in int(seconds * hz):
		own = push.step(0.0, force_y, grounded, own, 0.0, G, dt)
		grounded = grounded and not push.launched
		if not grounded:
			own -= G * dt
	return own + push.vy


# (F - g) tau
func _test_physics_force_over_g_settles_at_its_climb_speed() -> void:
	var speed := _physics_force_speed(20.0, 60.0, 10.0)
	if absf(speed - 10.0 * Push.PHYSICS_RISE_FADE_TIME) >= 0.2:
		_fail("a physics force of 20 settles at %.3f m/s, expected 6.667" % speed)


func _test_physics_force_up_to_g_leaves_a_standing_player_on_the_ground() -> void:
	for force_y: float in [5.0, G]:
		var speed := _physics_force_speed(force_y, 60.0, 2.0)
		if speed != 0.0:
			_fail("a physics force of %.0f moved a standing player at %.3f m/s" % [force_y, speed])


func _test_physics_impulse_does_not_stop_a_fall() -> void:
	var push := Push.PhysicsPush.new()
	var own := push.step(3.0, 0.0, false, -8.0, 0.0, G, 1.0 / 60.0)
	if push.vy + own >= 0.0:
		_fail("a physics impulse of 3 stopped a fall at 8 m/s")


# tau = sink / g = 0.1 s: half a second is five of them.
func _test_glider_takes_a_physics_push_back_to_its_sink_speed() -> void:
	var push := Push.PhysicsPush.new()
	push.vy = 10.0
	push.launched = true
	var own := -1.0
	for _frame in 30:
		own = push.step(0.0, 0.0, false, own, 1.0, G, 1.0 / 60.0)
		# player.gd: gravity, held at the glider's sink speed.
		own = maxf(own - G / 60.0, -1.0)
	if push.vy != 0.0:
		_fail("the glider left a push of %.3f m/s" % push.vy)
	if absf(own + 1.0) >= 1e-3:
		_fail("the glider sinks at %.3f m/s, expected -1.0" % own)


func _fail(msg: String) -> void:
	_failures.append(msg)


func _finish() -> void:
	if _failures.is_empty():
		print("[test_scene_push] PASS")
		quit(0)
		return
	for f in _failures:
		printerr(f)
	printerr("[test_scene_push] FAIL: %d case(s)" % _failures.size())
	quit(1)
