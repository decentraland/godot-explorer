class_name AnalyticsController
extends RefCounted

## RefCounted controller for the GDScript side of the analytics pipeline. Held alive by Global's
## strong reference; signal connections do not own RefCounted targets on their own.
##
## Owns a transient Timer node only while polling for the player's first horizontal movement;
## the timer is freed as soon as `first_move_in_world` fires (or `loading_started` preempts it).
## No persistent scene-tree presence outside that one-shot polling window.
##
## Responsibilities:
##   • EULA consent gate (returning users in setup(), fresh accept via on_eula_accepted_locally).
##   • Firebase `login_success` on wallet_connected, suppressed for session recoveries.
##   • Firebase one-shot `first_move_in_world` after the player's first real movement.
##   • Firebase one-shot `first_social_action` (emote, friend request/accept, chat).
##   • iOS SKAdNetwork registration on every launch (conversion value from the saved one-shots).
##   • First app open on the day after the first open, each once: Segment `d1_retained_client`
##     (#3631), then Tenjin + Firebase `d1_retained` (#3633).

# Horizontal velocity (m/s) above which we consider the player has "really moved" — filters
# physics drift and small camera corrections from triggering first_move_in_world.
const _MOVE_IN_WORLD_VELOCITY_THRESHOLD: float = 0.5

# 10 Hz polling is plenty for "first move" detection; cheaper than _process at 60 fps.
const _FIRST_MOVE_POLL_INTERVAL: float = 0.1

# Set to true while `try_recover_account` is restoring a previous session so the synthetic
# `wallet_connected` it emits doesn't get logged as a fresh `login_success` Firebase event.
var _wallet_connected_is_session_recovery: bool = false

# Lazily created when armed by loading_finished; queue_free'd when the event fires.
var _first_move_poll_timer: Timer = null


## Called by Global right after `AnalyticsController.new()`. RefCounted has no _ready, so this
## stand-in performs the one-time setup (EULA gate for returning users + signal wiring).
func setup() -> void:
	if Global.metrics == null:
		return

	# Returning user: EULA already accepted on a prior run. Open the consent gate at startup so
	# queued events ship. Segment ↔ Firebase link is handled automatically by Metrics (user_id /
	# session_id seeded as Firebase user properties; `Firebase Init` Segment event queued via the
	# plugin's app-instance-id signal).
	if Global.get_config().terms_and_conditions_version == Global.TERMS_AND_CONDITIONS_VERSION:
		Global.metrics.set_eula_accepted.call_deferred(true)

	# SKAdNetwork registration (iOS), every launch. Any accepted T&C version counts, so a
	# re-accept after a terms bump never lowers the conversion value.
	var config := Global.get_config()
	Global.metrics.register_skan_install(
		config.terms_and_conditions_version > 0,
		config.first_move_in_world_sent,
		config.first_social_action_sent,
		config.d1_retained_tenjin_sent
	)

	# Connection order is load-bearing: this handler must run BEFORE lobby.gd's
	# `_on_wallet_connected` because `track_login` reads the wallet address from the signal arg
	# (lobby's handler is what calls `metrics.update_identity`, so `common.dcl_eth_address` is
	# stale at this point). We connect here in Global._ready, before the lobby scene loads.
	Global.metrics.d1_retained_delivered.connect(_on_d1_retained_delivered)
	if not config.d1_retained_sent and not config.d1_retained_pending.is_empty():
		Global.metrics.resend_d1_retained(config.d1_retained_pending)

	Global.player_identity.wallet_connected.connect(_on_wallet_connected_track_login)
	Global.player_identity.guest_login_outcome.connect(_on_guest_login_outcome)
	Global.loading_started.connect(_on_loading_started)
	Global.loading_finished.connect(_on_loading_finished)


## Called by lobby.gd when the user clicks "Accept" on the EULA. Opens the consent gate (which
## auto-flushes queued pre-consent events) and fires the Firebase `eula_accepted` Key Event.
func on_eula_accepted_locally() -> void:
	if Global.metrics == null:
		return
	Global.metrics.set_eula_accepted(true)
	Global.metrics.track_eula_accepted()
	_send_d1_retained_conversions()


## Called by lobby.gd right before `try_recover_account`. Suppresses the next `wallet_connected`
## emission from being counted as a fresh `login_success`. The flag clear is scheduled for the
## start of the NEXT frame (via `process_frame` one-shot) — NOT via call_deferred, because that
## queue is FIFO and would clear before Rust's deferred emit_signal runs at end of this frame.
func mark_wallet_connected_as_recovery() -> void:
	_wallet_connected_is_session_recovery = true
	var tree := Engine.get_main_loop() as SceneTree
	tree.process_frame.connect(_clear_wallet_connected_session_recovery_flag, CONNECT_ONE_SHOT)


func _clear_wallet_connected_session_recovery_flag() -> void:
	_wallet_connected_is_session_recovery = false


func _on_wallet_connected_track_login(
	address: String, _chain_id: int, is_guest_value: bool
) -> void:
	if _wallet_connected_is_session_recovery:
		return
	if Global.metrics == null:
		return
	Global.metrics.track_login(address, is_guest_value)


## Forwards each silent thirdweb guest-login attempt to Segment as a "Guest Wallet Creation"
## event (see SegmentEventGuestWalletCreation). Emitted by DclPlayerIdentity from the login
## task; not gated on session recovery — a recovered session doesn't re-run guest_login, so
## this only fires on genuine attempts. The EULA consent gate in Metrics still applies.
func _on_guest_login_outcome(
	outcome: String, is_new_user: bool, failure_reason: String, http_status: int, duration_ms: int
) -> void:
	if Global.metrics == null:
		return
	Global.metrics.track_guest_wallet_creation(
		outcome, is_new_user, failure_reason, http_status, duration_ms
	)


## Fires `first_social_action` the first time this install performs `action` (`emote`,
## `friend_request`, `friend_accept` or `chat`). Safe to call on every such action.
func track_first_social_action(action: String) -> void:
	if Global.metrics == null:
		return
	var config := Global.get_config()
	if config.first_social_action_sent:
		return
	var identity := Global.player_identity
	var is_guest: bool = (
		identity.is_guest
		or (identity.is_thirdweb_guest() and not identity.is_thirdweb_guest_upgraded())
	)
	# Burn the one-shot only when the event was logged (Android + EULA accepted).
	if Global.metrics.track_first_social_action(action, is_guest):
		config.first_social_action_sent = true
		config.save_to_settings_file()


## Called by SessionTracker at every app open it reports as `App Opened` (cold and warm).
func check_d1_retained(start_kind: String) -> void:
	if Global.metrics == null:
		return
	var config := Global.get_config()
	if config.d1_retained_sent or config.d1_ineligible or not config.d1_retained_pending.is_empty():
		_send_d1_retained_conversions()
		return
	var changes: Dictionary = Global.metrics.check_d1_retained(
		config.d1_first_open_local_date,
		config.d1_first_open_utc_offset_minutes,
		config.d1_first_open_at,
		config.d1_retained_sent,
		config.d1_ineligible,
		config.settings_existed_at_load,
		start_kind
	)
	if changes.is_empty():
		return
	for key in changes:
		config.set(key, changes[key])
	config.save_to_settings_file()
	_send_d1_retained_conversions()


## Tenjin + Firebase `d1_retained`, owed once Segment's fired. Each is retried at later opens
## until its SDK takes it (Tenjin waits for the EULA and the ATT answer).
func _send_d1_retained_conversions() -> void:
	var config := Global.get_config()
	if not config.d1_retained_sent and config.d1_retained_pending.is_empty():
		return
	var changed := false
	if not config.d1_retained_tenjin_sent and Global.metrics.track_d1_retained_tenjin():
		config.d1_retained_tenjin_sent = true
		changed = true
	if (
		not config.d1_retained_firebase_sent
		and Global.metrics.track_d1_retained_firebase(config.d1_first_open_local_date)
	):
		config.d1_retained_firebase_sent = true
		changed = true
	if changed:
		config.save_to_settings_file()


func _on_d1_retained_delivered() -> void:
	var config := Global.get_config()
	config.d1_retained_sent = true
	config.d1_retained_pending = ""
	config.save_to_settings_file()


func _on_loading_started() -> void:
	_stop_first_move_poller()


func _on_loading_finished() -> void:
	if Global.get_config().first_move_in_world_sent:
		return
	_start_first_move_poller()


## Creates the polling Timer under Global (so it shares Global's lifetime) and starts it.
## No-op if already running.
func _start_first_move_poller() -> void:
	if _first_move_poll_timer != null:
		return
	_first_move_poll_timer = Timer.new()
	_first_move_poll_timer.name = "FirstMovePoller"
	_first_move_poll_timer.wait_time = _FIRST_MOVE_POLL_INTERVAL
	_first_move_poll_timer.one_shot = false
	_first_move_poll_timer.autostart = true
	_first_move_poll_timer.timeout.connect(_on_first_move_poll_tick)
	Global.add_child.call_deferred(_first_move_poll_timer)


func _stop_first_move_poller() -> void:
	if _first_move_poll_timer == null:
		return
	_first_move_poll_timer.queue_free()
	_first_move_poll_timer = null


## Public entry for sign-out: stop polling the player's first move so the timer
## doesn't read scene_runner.player_body_node after the Player is freed. The poll
## restarts on the next login via _on_wallet_connected_track_login().
func cancel_first_move_poll() -> void:
	_stop_first_move_poller()


func _on_first_move_poll_tick() -> void:
	if Global.scene_runner == null:
		return
	var player_body = Global.scene_runner.player_body_node
	if player_body == null:
		return
	if not "actual_velocity_xz" in player_body:
		return
	if player_body.actual_velocity_xz < _MOVE_IN_WORLD_VELOCITY_THRESHOLD:
		return
	# Persist the one-shot flag ONLY when the Firebase event was actually logged (Android + EULA
	# accepted). On other platforms or pre-EULA we still stop polling for this session, but the
	# flag stays false so a future session retries.
	var fired := false
	if Global.metrics != null:
		fired = Global.metrics.track_first_move_in_world()
	if fired:
		var config := Global.get_config()
		config.first_move_in_world_sent = true
		config.save_to_settings_file()
	_stop_first_move_poller()
