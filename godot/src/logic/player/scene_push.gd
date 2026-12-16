class_name ScenePush
extends RefCounted

# The current parcel scene's pushes on the local player, one tick at a time: the legacy `vector`,
# with the Unity explorer's rules (player.gd applies most of them), and the physical
# `physics_vector` of dcl-one#4496. Unit-tested headless in test/player/test_scene_push.gd.

# Unity steps the character at 50 Hz. A legacy vertical force between g and 4g makes the vertical
# speed step up and back around 0, and the drift that leaves depends on that step (30 N climbs
# about 0.2 m/s, 11 N sinks about 0.29 m/s), so it is stepped at Unity's rate at any frame rate.
const LEGACY_FORCE_TICK := 0.02
# player.gd keeps the speed in a float32 Vector3 and this steps it in doubles, so a tick that brings
# it back to 0 can leave it a hair above: that does not count as rising.
const LEGACY_RISING_EPSILON := 1e-4
# Within this height above the ground an upward legacy impulse gives the jumps back (Unity
# ApplyExternalImpulse.JUMP_RESET_GROUND_DISTANCE).
const LEGACY_JUMP_RESET_DISTANCE := 1.0
# While the speed a physics push gives rises, it fades with this time constant, the rate the
# horizontal pushes fade at (1 / EXT_ENV_DRAG). A fall does not fade.
const PHYSICS_RISE_FADE_TIME := 1.0 / 1.5
# The vertical speed a push holds the player within: past it a force over 4g would build speed
# the player never moves at.
const MAX_PUSH_SPEED := 50.0

# The tick's legacy force over the character mass, glider wind included, and its legacy impulses.
var legacy_acceleration := Vector3.ZERO
var legacy_impulses := PackedVector3Array()
# The tick's physics force and the sum of its physics impulses, over the character mass.
var physics_acceleration := Vector3.ZERO
var physics_impulse := Vector3.ZERO
var physics := PhysicsPush.new()
# Unity ApplyGravity: a legacy force of g or more lifts a standing player. `force_lifted` holds
# until the player touches the floor again, so the walkable-support ray, which reaches 0.1 m
# down, does not land it mid-hover.
var force_lifts := false
var force_lifted := false
var _legacy_clock := LegacyForceClock.new()


# Takes this tick's pushes (Godot axes) before gravity. `wind`: what an open glider scales the
# legacy force by, the vertical part included (Unity ApplyExternalForce.cs).
func sample(runner: SceneManager, mass: float, wind: float, gravity: float) -> void:
	legacy_acceleration = runner.get_active_external_force() / mass * wind
	legacy_impulses = runner.consume_pending_impulses()
	physics_acceleration = runner.get_active_physics_force() / mass
	physics_impulse = Vector3.ZERO
	for impulse in runner.consume_pending_physics_impulses():
		physics_impulse += impulse / mass
	force_lifts = legacy_acceleration.y >= gravity
	if not force_lifts:
		force_lifted = false


# The physics push's tick (PhysicsPush.step); returns the player's own vertical speed.
func step_physics(
	grounded: bool, own_vy: float, glide_sink: float, gravity: float, dt: float
) -> float:
	return physics.step(
		physics_impulse.y, physics_acceleration.y, grounded, own_vy, glide_sink, gravity, dt
	)


# The tick's horizontal velocity change from physics pushes, which follow the legacy rules there.
func physics_xz(dt: float) -> Vector3:
	var xz := physics_impulse + physics_acceleration * dt
	xz.y = 0.0
	return xz


# One frame of the airborne vertical speed under gravity less the legacy force's vertical part,
# stepped on Unity's tick while there is a force (LegacyForceClock).
func gravity_step(vy: float, fall_gravity: float, rise_gravity: float, dt: float) -> float:
	return _legacy_clock.step(vy, legacy_acceleration.y, fall_gravity, rise_gravity, dt)


# The vertical speed of a player on the ground: Unity ApplyGravity's grounded branch takes it off
# the ground when the legacy force is g or more, at what one of its ticks gives.
func ground_lift(gravity: float) -> float:
	if not force_lifts:
		return 0.0
	force_lifted = true
	_legacy_clock.restart()
	return (legacy_acceleration.y - gravity) * LEGACY_FORCE_TICK


# A teleport: the player carries no push.
func reset() -> void:
	force_lifted = false
	_legacy_clock.restart()
	physics.reset()


class LegacyForceClock:
	extends RefCounted

	var _since_tick := 0.0

	# The vertical speed `vy` after `dt` under gravity less a legacy vertical force `force_y`.
	# Gravity is `rise_gravity` while the speed rises, `fall_gravity` otherwise. With a force the
	# speed steps every LEGACY_FORCE_TICK and holds in between; without one it steps over `dt`.
	func step(
		vy: float, force_y: float, fall_gravity: float, rise_gravity: float, dt: float
	) -> float:
		if force_y == 0.0:
			_since_tick = 0.0
			return vy - (rise_gravity if vy > 0.0 else fall_gravity) * dt
		_since_tick += dt
		while _since_tick >= LEGACY_FORCE_TICK:
			_since_tick -= LEGACY_FORCE_TICK
			var gravity := rise_gravity if vy > LEGACY_RISING_EPSILON else fall_gravity
			vy -= (gravity - force_y) * LEGACY_FORCE_TICK
		return clampf(vy, -MAX_PUSH_SPEED, MAX_PUSH_SPEED)

	# The force lifted the player off the ground on this frame: Unity's grounded tick.
	func restart() -> void:
		_since_tick = 0.0


# The vertical speed physics pushes add to the player's own. With the player's own speed it makes
# one ballistic speed under plain gravity (no 4x while rising, no fall cancel), which fades with
# PHYSICS_RISE_FADE_TIME while it rises. Horizontally physics pushes join the legacy push
# velocity, whose rules are the same.
class PhysicsPush:
	extends RefCounted

	var vy := 0.0
	# A push lifted the player off the ground and it still rises: it is not on the ground.
	var launched := false

	# One tick, before the player's own vertical move: takes the tick's physics impulse and force
	# (vertical parts). `grounded`: the player stands on the ground; `own_vy`: its own vertical
	# speed, which gravity drives in the air; `glide_sink`: the glider's sink speed while gliding,
	# 0 otherwise. Returns the player's own vertical speed after the tick; `launched` then says
	# whether the push holds the player off the ground. Without a push it does nothing.
	func step(
		impulse_y: float,
		force_y: float,
		grounded: bool,
		own_vy: float,
		glide_sink: float,
		gravity: float,
		dt: float
	) -> float:
		if vy == 0.0 and impulse_y == 0.0 and force_y == 0.0 and not launched:
			return own_vy
		vy += impulse_y
		if grounded and not launched:
			# The ground stops what is left of a landing's fall and holds the player until the
			# push beats this tick's gravity, which player.gd then applies to its own speed.
			var lift := vy + minf(own_vy, 0.0) + force_y * dt
			own_vy = maxf(own_vy, 0.0)
			launched = lift > gravity * dt
			vy = lift if launched else 0.0
		elif glide_sink > 0.0:
			# The glider fades the push toward what the force holds against it, with the time
			# constant at which gravity settles at the sink speed.
			var tau := glide_sink / gravity
			var target := force_y * tau
			vy = target + (vy - target) * exp(-dt / tau)
		else:
			# player.gd applies gravity to the player's own speed; the push takes in what that
			# pulled down each tick, so the two never run apart against the clamp. The push
			# fades while it rises; a jump's own rise keeps its own slowdown.
			vy += minf(own_vy, 0.0)
			own_vy = maxf(own_vy, 0.0)
			vy += (force_y - maxf(vy, 0.0) / PHYSICS_RISE_FADE_TIME) * dt
		vy = clampf(vy, -MAX_PUSH_SPEED, MAX_PUSH_SPEED)
		if vy + own_vy <= 0.0:
			launched = false
			# Without a force the push is spent once the player falls: the fall goes back to its
			# own speed and player.gd's rules.
			if force_y == 0.0:
				own_vy += vy
				vy = 0.0
		return own_vy

	# The player hit a ceiling: the push stops rising.
	func stop_rise() -> void:
		if vy > 0.0:
			vy = 0.0
			launched = false

	func reset() -> void:
		vy = 0.0
		launched = false
