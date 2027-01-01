extends Node

## ConnectionQualityMonitor
##
## Autoload that periodically HEADs the current realm's /about (or peer_base when
## no realm is set) to assess connection quality. Emits signals consumed by the
## toast and modal systems.
##
## Two decoupled layers:
##
##   1. Connection health — a truthful, ping-driven 0..1 score with hysteresis bands.
##      A fail lowers it (a hang/timeout more than a quick refusal); a success raises it
##      (a slow success heals less than a fast one). The UI NEVER alters this score, so it
##      always reflects the real network. Separate enter/exit thresholds mean a single lucky
##      ping cannot move the state out of LOST, so the modal cannot flap. A ping that hangs
##      while downloads keep receiving bytes is a slow link, not a lost one: POOR, never LOST.
##
##   2. Feedback policy — decides WHEN to show/re-show the toast & modal. The "Retry" button
##      is cosmetic (it does not reconnect anything — see modal_manager._on_connection_lost_primary),
##      so here Retry only SNOOZES the modal: it hides it and stays quiet for a window while the
##      connection stays objectively LOST underneath. The snooze window backs off (grows) on each
##      successive retry and decays back toward its base during calm; a genuine recovery resets it.
##      Only leaving LOST dismisses the modal for good.
##
## Polling:
##   - Slow (10s): happy path, when health is solidly good
##   - Fast (0.5s): investigation mode, while degraded or still recovering
##
## Feedback (consumes health state):
##   - POOR → poor connection toast (in the explorer), LOST → connection lost modal

enum State { GOOD, POOR, LOST }

const FAST_POLL_SECONDS: float = 0.5
const SLOW_POLL_SECONDS: float = 10.0
const REQUEST_TIMEOUT_SECONDS: float = 3.0

# --- Health-score tunables (layer 1) ---------------------------------------
# Defaults give POOR at ~2 and LOST at ~4 accumulated failures (matching the old
# consecutive-error thresholds) but, unlike a counter, the score also heals on success
# so intermittent loss does not march straight to LOST.
const HEALTH_START: float = 1.0
const HEALTH_W_FAIL: float = 0.23  # quick failure (connection refused, etc.)
const HEALTH_W_TIMEOUT: float = 0.26  # request hung until REQUEST_TIMEOUT (worse than a quick fail)
const HEALTH_W_OK: float = 0.34  # heal per fast success (~3 clean pings fully recover)

const BAND_POOR_ENTER: float = 0.55  # GOOD → POOR
const BAND_POOR_EXIT: float = 0.65  # POOR → GOOD  (exit > enter ⇒ hysteresis)
const BAND_LOST_ENTER: float = 0.25  # → LOST
const BAND_LOST_EXIT: float = 0.45  # leave LOST only once health climbs back above this
# Where arriving bytes hold health: POOR, and more than one timed-out ping above LOST
# (BAND_LOST_ENTER + HEALTH_W_TIMEOUT < SLOW_FLOOR < BAND_POOR_ENTER).
const SLOW_FLOOR: float = 0.53

# --- Snooze tunables (layer 2): exponential backoff with time decay --------
const SNOOZE_BASE: float = 10.0  # quiet window the first retry buys
const SNOOZE_GROWTH: float = 2.0  # each further retry multiplies the window
const SNOOZE_MAX: float = 120.0  # cap on the quiet window
const SNOOZE_DECAY_HALFLIFE: float = 45.0  # excess-over-base halves every this many seconds of calm

var _state: State = State.GOOD
# Truthful connection health in [0, 1]. Driven only by ping outcomes, never by the UI.
var _health: float = HEALTH_START
var _poll_timer: Timer = null
var _is_checking: bool = false
var _check_generation: int = 0
var _ios_retry_used: bool = false
# True while a connection_lost modal opened *by us* is on screen. Used so that
# _on_connection_restored only dismisses our own modal, not e.g. a teleport modal
# that the user opened in the meantime.
var _showing_our_modal: bool = false
# Feedback snooze: while now < _snooze_until the modal stays hidden even if health is LOST.
var _snooze_until: float = 0.0
# Window the NEXT retry will apply (grows on retry, decays toward SNOOZE_BASE during calm).
var _snooze_next: float = SNOOZE_BASE
var _snooze_last_update: float = 0.0

# What the "Connection Lost" Segment event reports: the last checks, and the current loss
# (from the dialog's first opening until the connection is restored).
var _failed_checks: int = 0
var _last_error: String = ""
var _last_check_ms: int = 0
var _last_ok_at: float = -1.0
var _lost_since: float = -1.0
var _lost_shown: int = 0
var _lost_retries: int = 0


func _ready() -> void:
	_snooze_last_update = _now()

	_poll_timer = Timer.new()
	_poll_timer.wait_time = FAST_POLL_SECONDS
	_poll_timer.timeout.connect(_on_poll_timeout)
	add_child(_poll_timer)
	# Timer is started in _async_connect_signals after Global is fully initialized.

	_async_connect_signals()


## Global._ready() awaits the startup cache clear before creating modal_manager, so
## it can still be null here. Must yield on a real frame: a call_deferred self-retry
## is re-entered by the same MessageQueue flush and spins until the queue overflows.
func _async_connect_signals() -> void:
	while Global.modal_manager == null:
		await get_tree().process_frame
	Global.modal_manager.connection_lost_retry.connect(_on_retry)
	Global.modal_manager.connection_lost_exit.connect(_on_exit)

	# Pause polling while a realm change is in flight so 404s / slow /about calls
	# on the new realm don't get counted as connection failures.
	Global.realm.realm_changing.connect(_on_realm_changing)
	Global.realm.realm_changed.connect(_on_realm_changed)
	Global.realm.realm_change_failed.connect(_on_realm_change_failed)

	# Before a realm is set (lobby / backpack / discover), _get_health_url() falls
	# back to peer_base() so we still detect real connection loss on those screens.
	_poll_timer.start()


## True while the connection is healthy enough that the app isn't in an error state. Read by
## ReviewPromptCoordinator, which must never put a rating prompt over a connection problem.
func is_connection_healthy() -> bool:
	return _state == State.GOOD


func _now() -> float:
	return Time.get_ticks_msec() / 1000.0


func _on_poll_timeout() -> void:
	if _is_checking:
		return
	_async_check_connection()


func _async_check_connection() -> void:
	_is_checking = true
	var generation := _check_generation

	var url := _get_health_url()
	if url.is_empty():
		_is_checking = false
		return

	# HEAD instead of GET: we only care about reachability + status code, not the
	# /about payload (which is several KB of realm metadata per poll).
	# Pass an explicit HTTP timeout slightly above the async_race below so the underlying
	# request aborts at the HTTP layer (~4s) instead of lingering on the default 60s. Without
	# this, abandoned requests during an outage hold slots in the shared request queue (limit
	# 10) and starve recovery checks, so health stays stuck even after connectivity returns.
	var promise: Promise = Global.http_requester.request_json_with_timeout(
		url, HTTPClient.METHOD_HEAD, "", {}, REQUEST_TIMEOUT_SECONDS + 1.0
	)
	var timeout_promise := _create_timeout_promise(REQUEST_TIMEOUT_SECONDS)

	var start_ms := Time.get_ticks_msec()
	var result = await PromiseUtils.async_race([promise, timeout_promise])
	var elapsed_ms := Time.get_ticks_msec() - start_ms

	# Discard result if a retry happened or the realm changed while this request was in-flight
	if generation != _check_generation or url != _get_health_url():
		_is_checking = false
		return

	var timed_out := not promise.is_resolved()
	var ok := promise.is_resolved() and not (result is PromiseError)
	var latency_seconds := elapsed_ms / 1000.0
	# Downloads kept receiving bytes while the ping hung: the link is slow, not gone.
	var traffic_age_ms: int = Global.content_provider.get_last_traffic_age_ms()
	var slow := timed_out and traffic_age_ms >= 0 and traffic_age_ms <= elapsed_ms

	var error := ""
	if not ok:
		error = "timeout" if timed_out else str(result.get_error())
		if timed_out:
			printerr(
				(
					"[ConnectionQualityMonitor] Request timed out after %d ms (health %.2f)"
					% [elapsed_ms, _health]
				)
			)
		else:
			printerr(
				"[ConnectionQualityMonitor] Request failed (health %.2f): %s" % [_health, error]
			)
	_record_check(ok, elapsed_ms, error)

	# Layer 1: update truthful health, then derive the new state.
	var prev_state := _state
	_observe_health(ok, latency_seconds, timed_out, slow)

	# Investigate fast while degraded or still recovering; slow only when solidly good.
	if not ok or _health < BAND_POOR_EXIT:
		_set_poll_interval(FAST_POLL_SECONDS)
	else:
		_set_poll_interval(SLOW_POLL_SECONDS)

	# Layer 2: feedback (toast / modal) reacting to the state transition.
	await _async_update_feedback(prev_state)
	_is_checking = false


func _record_check(ok: bool, elapsed_ms: int, error: String) -> void:
	_last_check_ms = elapsed_ms
	if ok:
		_failed_checks = 0
		_last_ok_at = _now()
	else:
		_failed_checks += 1
		_last_error = error


# --- Layer 1: connection health --------------------------------------------
func _observe_health(ok: bool, latency_seconds: float, timed_out: bool, slow: bool) -> void:
	if slow:
		_health = maxf(_health - HEALTH_W_TIMEOUT, SLOW_FLOOR)
	elif not ok:
		_health -= HEALTH_W_TIMEOUT if timed_out else HEALTH_W_FAIL
	else:
		var latency_factor := clampf(1.0 - latency_seconds / REQUEST_TIMEOUT_SECONDS, 0.0, 1.0)
		_health += HEALTH_W_OK * latency_factor
	_health = clampf(_health, 0.0, 1.0)
	_state = _classify_state()


func _classify_state() -> State:
	var h := _health
	if _state == State.LOST:
		# Hysteresis: leave LOST only once health climbs well past the entry threshold.
		if h >= BAND_LOST_EXIT:
			return State.GOOD if h >= BAND_POOR_EXIT else State.POOR
		return State.LOST
	if _state == State.POOR:
		if h < BAND_LOST_ENTER:
			return State.LOST
		if h >= BAND_POOR_EXIT:
			return State.GOOD
		return State.POOR
	# GOOD
	if h < BAND_LOST_ENTER:
		return State.LOST
	if h < BAND_POOR_ENTER:
		return State.POOR
	return State.GOOD


# --- Layer 2: feedback policy ----------------------------------------------
func _async_update_feedback(prev_state: State) -> void:
	var has_explorer := Global.get_explorer() != null

	# On the way down, and when a cut ends on a link that is still poor.
	if _state == State.POOR and prev_state != State.POOR and has_explorer:
		_on_poor_connection()

	# Leaving LOST (or back to GOOD) is the ONLY thing that dismisses the modal for real.
	var restored := (
		(_state == State.GOOD and prev_state != State.GOOD)
		or (prev_state == State.LOST and _state != State.LOST)
	)
	if restored:
		_on_connection_restored()
		_snooze_next = SNOOZE_BASE  # clean slate: a later, unrelated problem starts fresh
		_snooze_last_update = _now()
		return

	# Only LOST alarms: a POOR connection gets the toast, never the modal.
	if _state == State.LOST and not _showing_our_modal and _now() >= _snooze_until:
		await _async_on_connection_lost()


func _create_timeout_promise(timeout_seconds: float) -> Promise:
	var p := Promise.new()
	get_tree().create_timer(timeout_seconds).timeout.connect(func(): p.reject("timeout"))
	return p


func _set_poll_interval(interval: float) -> void:
	if _poll_timer.wait_time != interval:
		_poll_timer.wait_time = interval
		_poll_timer.start()


func _get_health_url() -> String:
	var realm_url: String = Global.realm.realm_url
	if realm_url.is_empty():
		return DclUrls.peer_base() + "/about"
	if not realm_url.ends_with("/"):
		realm_url += "/"
	return realm_url + "about"


func _on_poor_connection() -> void:
	if not Global.get_explorer():
		return
	NotificationsManager.show_system_toast(
		tr("TOAST_POOR_CONNECTION_TITLE"),
		tr("TOAST_POOR_CONNECTION_BODY"),
		"poor_connection",
		"alert"
	)


func _async_on_connection_lost() -> void:
	# On iOS: first time show retry, second time show modal without buttons
	var hide_buttons := OS.get_name() == "iOS" and _ios_retry_used
	_showing_our_modal = true
	if _lost_since < 0.0:
		_lost_since = _now()
	_lost_shown += 1
	_track_connection_lost("shown")
	await Global.modal_manager.async_show_connection_lost_modal(hide_buttons)
	# Exit handling is wired via Global.modal_manager.connection_lost_exit → _on_exit
	# in _ready(). modal_manager._on_connection_lost_secondary intentionally does not
	# close the modal so it stays visible while get_tree().quit() runs.


func _on_connection_restored() -> void:
	_ios_retry_used = false
	if _lost_since >= 0.0:
		_track_connection_lost("restored")
		_clear_loss()
	if Global.get_explorer() != null:
		# What failed while the network was down is asked again now, not on the next move.
		Global.scene_runner.retry_failed_gltfs()
		Global.scene_fetcher.network_restored()
		Global.comms.network_restored()
	if _showing_our_modal:
		_showing_our_modal = false
		Global.modal_manager.close_current_modal()


func _on_exit() -> void:
	_poll_timer.stop()
	_track_modal_click("exit")
	# Best effort: flush() only queues the send and quit() ends the process this frame.
	Global.metrics.flush()
	get_tree().quit()


func _on_retry() -> void:
	# Retry is cosmetic w.r.t. the network: it does NOT touch health. It only snoozes the
	# modal, with the quiet window backing off on each successive retry (and decaying during
	# calm). Health stays objectively LOST, so if the connection is still down the modal
	# returns once the snooze expires (buttonless on iOS).
	_lost_retries += 1
	_track_modal_click("retry")
	var now := _now()
	_decay_snooze(now)
	_snooze_until = now + _snooze_next
	_snooze_next = minf(_snooze_next * SNOOZE_GROWTH, SNOOZE_MAX)
	# modal_manager._on_connection_lost_primary already closed the modal.
	_showing_our_modal = false
	if OS.get_name() == "iOS":
		_ios_retry_used = true


func _decay_snooze(now: float) -> void:
	# Relax the backoff back toward SNOOZE_BASE for the calm time elapsed since last update.
	var dt := now - _snooze_last_update
	_snooze_last_update = now
	var excess := _snooze_next - SNOOZE_BASE
	if dt > 0.0 and excess > 0.0:
		excess *= pow(0.5, dt / SNOOZE_DECAY_HALFLIFE)
		_snooze_next = SNOOZE_BASE + excess


func _on_realm_changing() -> void:
	# Discard any in-flight check and stop pinging until the realm change settles.
	_poll_timer.stop()
	_check_generation += 1
	_is_checking = false
	_reset_health()


func _on_realm_changed() -> void:
	# New realm is validated: (re)start polling from a clean slate.
	_resume_polling()


func _on_realm_change_failed(_new_realm_string: String, _reason: String) -> void:
	# Realm change was rejected. Resume polling either against the previous realm
	# (if any) or against the peer_base() fallback used in the pre-realm screens.
	_resume_polling()


func _reset_health() -> void:
	_health = HEALTH_START
	_state = State.GOOD
	_failed_checks = 0
	_last_error = ""
	_last_ok_at = -1.0
	_clear_loss()
	_snooze_until = 0.0
	_snooze_next = SNOOZE_BASE
	_snooze_last_update = _now()
	if _showing_our_modal:
		_showing_our_modal = false
		Global.modal_manager.close_current_modal()


func _resume_polling() -> void:
	_reset_health()
	_set_poll_interval(FAST_POLL_SECONDS)
	_poll_timer.start()


# --- Diagnostics -----------------------------------------------------------
func _seconds_lost() -> float:
	return _now() - _lost_since if _lost_since >= 0.0 else 0.0


func _track_connection_lost(trigger: String) -> void:
	var seconds_since_ok := _now() - _last_ok_at if _last_ok_at >= 0.0 else -1.0
	# Pulse is UDP and this check is HTTP: whether Pulse is still up tells a dead network
	# from an unreachable realm.
	var pulse_state: String = Global.comms.get_debug_room_info().get("pulse_state", "")
	Global.metrics.track_connection_lost(
		trigger,
		_health,
		_failed_checks,
		_last_error,
		_last_check_ms,
		seconds_since_ok,
		_get_health_url().get_slice("/", 2),
		Global.get_explorer() != null,
		pulse_state,
		_lost_shown,
		_lost_retries,
		_seconds_lost()
	)


func _track_modal_click(button: String) -> void:
	Global.metrics.track_click_button(
		button, "CONNECTION_LOST_MODAL", JSON.stringify({"lost_seconds": roundi(_seconds_lost())})
	)


func _clear_loss() -> void:
	_lost_since = -1.0
	_lost_shown = 0
	_lost_retries = 0
