extends SceneTree

# Loads the real monitor with its Global dependency replaced by test services, and checks
# what it reports to Segment around the "Connection lost" dialog.
const MONITOR_PATH := "res://src/connection_quality_monitor.gd"
const SCREEN := "CONNECTION_LOST_MODAL"
var failures := 0
var services: TestServices
var monitor


class TestRealm:
	extends Node
	signal realm_changing
	signal realm_changed
	signal realm_change_failed(new_realm: String, reason: String)
	var realm_url := "https://realm-provider-ea.decentraland.org/main"


class TestModals:
	extends Node
	signal connection_lost_retry
	signal connection_lost_exit
	var shown := 0
	var closes := 0

	func async_show_connection_lost_modal(_hide_buttons: bool = false) -> void:
		shown += 1

	func close_current_modal() -> void:
		closes += 1


class TestComms:
	extends Node

	func get_debug_room_info() -> Dictionary:
		return {"pulse_state": "established"}


class TestMetrics:
	extends RefCounted
	var lost: Array[Dictionary] = []
	var clicks: Array = []
	var flushes := 0

	# Same arguments as Metrics.track_connection_lost.
	# gdlint: ignore=function-arguments-number
	func track_connection_lost(
		trigger: String,
		health: float,
		failed_checks: int,
		last_error: String,
		last_check_ms: int,
		seconds_since_ok: float,
		probe_host: String,
		in_world: bool,
		pulse_state: String,
		shown_count: int,
		retries: int,
		lost_seconds: float
	) -> void:
		(
			lost
			. append(
				{
					"trigger": trigger,
					"health": health,
					"failed_checks": failed_checks,
					"last_error": last_error,
					"last_check_ms": last_check_ms,
					"seconds_since_ok": seconds_since_ok,
					"probe_host": probe_host,
					"in_world": in_world,
					"pulse_state": pulse_state,
					"shown_count": shown_count,
					"retries": retries,
					"lost_seconds": lost_seconds,
				}
			)
		)

	func track_click_button(button: String, screen: String, extra: String) -> void:
		clicks.append([button, screen, extra])

	func flush() -> void:
		flushes += 1


class TestServices:
	extends Node
	var realm := TestRealm.new()
	var modal_manager := TestModals.new()
	var comms := TestComms.new()
	var metrics := TestMetrics.new()

	func get_explorer() -> Node:
		return null

	func show_system_toast(_title: String, _body: String, _id: String, _icon: String) -> void:
		pass


func _init() -> void:
	_async_run.call_deferred()


func _expect(value: bool, label: String) -> void:
	if not value:
		failures += 1
		printerr(label)


func _new_monitor() -> void:
	services = TestServices.new()
	root.add_child(services)
	var source := FileAccess.get_file_as_string(MONITOR_PATH)
	source = source.replace("extends Node\n", "extends Node\nvar services\n")
	source = source.replace("Global.", "services.")
	source = source.replace("NotificationsManager.", "services.")
	var script := GDScript.new()
	script.source_code = source
	_expect(script.reload() == OK, "monitor compiles")
	monitor = script.new()
	monitor.services = services
	root.add_child(monitor)
	# Checks would hit the network: the test drives the recorded results directly.
	monitor._poll_timer.stop()


func _free_monitor() -> void:
	monitor.free()
	services.realm.free()
	services.modal_manager.free()
	services.comms.free()
	services.free()


func _lose_connection(failed: int) -> void:
	for i in failed:
		monitor._record_check(false, 3000, "timeout")
	monitor._health = 0.2


func _async_run() -> void:
	var metrics: TestMetrics

	_new_monitor()
	metrics = services.metrics
	_lose_connection(4)
	await monitor._async_on_connection_lost()
	_expect(metrics.lost.size() == 1, "opening the dialog reports it")
	var shown: Dictionary = metrics.lost[0]
	_expect(shown.trigger == "shown", "the first report is 'shown'")
	_expect(shown.failed_checks == 4, "it counts the failed checks in a row")
	_expect(shown.last_error == "timeout", "it carries the last error")
	_expect(shown.last_check_ms == 3000, "it carries the last check's duration")
	_expect(shown.seconds_since_ok < 0.0, "no successful check yet is unknown")
	_expect(shown.probe_host == "realm-provider-ea.decentraland.org", "it names the checked host")
	_expect(not shown.in_world, "out of a world")
	_expect(shown.pulse_state == "established", "it carries Pulse's state")
	_expect(shown.shown_count == 1 and shown.retries == 0, "first opening, no retry")
	_expect(is_equal_approx(shown.health, 0.2), "it carries the health score")

	services.modal_manager.connection_lost_retry.emit()
	_expect(
		metrics.clicks == [["retry", SCREEN, JSON.stringify({"lost_seconds": 0})]],
		"RETRY is tracked"
	)
	await monitor._async_on_connection_lost()
	_expect(metrics.lost[1].shown_count == 2, "a reopening counts")
	_expect(metrics.lost[1].retries == 1, "the reopening counts the RETRY")

	monitor._record_check(true, 120, "")
	monitor._on_connection_restored()
	_expect(metrics.lost.size() == 3, "recovery after the dialog is reported")
	var restored: Dictionary = metrics.lost[2]
	_expect(restored.trigger == "restored", "the recovery report is 'restored'")
	_expect(restored.failed_checks == 0, "a successful check ends the failure streak")
	_expect(restored.seconds_since_ok >= 0.0, "the successful check is known")
	_expect(restored.shown_count == 2 and restored.retries == 1, "it sums up the loss")

	monitor._on_connection_restored()
	_expect(metrics.lost.size() == 3, "a recovery without the dialog is not reported")

	_lose_connection(4)
	await monitor._async_on_connection_lost()
	services.realm.realm_changing.emit()
	monitor._on_connection_restored()
	_expect(metrics.lost.size() == 4, "a realm change drops the loss without 'restored'")
	_expect(monitor._failed_checks == 0, "a realm change starts the checks over")

	# Last case: EXIT also asks the tree to quit, which takes effect after this frame.
	_lose_connection(4)
	await monitor._async_on_connection_lost()
	_expect(metrics.lost[4].shown_count == 1, "a new loss starts its own count")
	var flushes := metrics.flushes
	services.modal_manager.connection_lost_exit.emit()
	_expect(metrics.clicks.back()[0] == "exit", "EXIT is tracked")
	_expect(metrics.flushes == flushes + 1, "EXIT flushes the click before quitting")

	_free_monitor()
	print("connection quality monitor tests: %d failures" % failures)
	if failures == 0:
		print("[test_connection_quality_monitor] PASS")
	quit(failures)
