extends Node

# Tests for the scene-authored nametag plate (#2811, `AvatarNametag`).
# Pins: an empty label is a color-only disc, spaces are preserved, long labels
# truncate, the authored colors land on the pill and the text, scene text cannot
# inject rich text, and where NameplateLayer draws the plate — one gap above the
# nametag, or in the nametag's slot when there is none. Also pins the plate staying
# frame-locked while it moves: the tag reads the pill that is drawn this frame, it
# carries the plate's exact delta, and the name-only size is reached without a pop.
#
# Runs as a scene, not --script: SceneNametag preloads project fonts, and --script
# compiles before the autoloads exist.

## Guards against a silent early return: every check below must have run.
const EXPECTED_CHECKS := 40

var _failures: Array[String] = []
var _checks: int = 0


func _ready() -> void:
	_test_empty_label_is_a_disc()
	_test_label_keeps_spaces()
	_test_label_truncates()
	_test_colors_and_text()
	_test_plate_gap_is_drawn_px()
	_test_tag_floats_above_the_nametag()
	_test_tag_takes_the_name_slot_without_a_nametag()
	_test_tag_keeps_itself_on_screen()
	_test_plate_scale_is_continuous()
	# Layout needs frames, and gdlint forbids an `await` in `_ready`.
	_async_test_real_plate_slot.call_deferred()


func _make() -> SceneNametag:
	var plate := SceneNametag.new()
	add_child(plate)
	plate.configure("Club Owner", Color.WHITE, Color.BLACK, Color.BLACK)
	return plate


func _test_empty_label_is_a_disc() -> void:
	var plate := _make()
	plate.configure("", Color.WHITE, Color.BLACK, Color.BLACK)
	_expect("empty label kept", "", plate.label_text)
	_expect("empty label draws no text", "", plate._label.text)
	_expect("empty label is square", true, is_equal_approx(plate.size.x, plate.size.y))
	plate.free()


func _test_label_keeps_spaces() -> void:
	var plate := _make()
	plate.configure("            ", Color.WHITE, Color.BLACK, Color.BLACK)
	var disc_width := plate.size.y
	_expect("spaces kept", "            ", plate.label_text)
	_expect("spaces widen the plate", true, plate.size.x > disc_width)
	plate.free()


func _test_label_truncates() -> void:
	var plate := _make()
	plate.configure("x".repeat(400), Color.WHITE, Color.BLACK, Color.BLACK)
	_expect("long label clamped to max width", SceneNametag.MAX_WIDTH, plate.size.x)
	_expect("long label clips", true, plate._label.clip_text)
	plate.free()


func _test_colors_and_text() -> void:
	var plate := _make()
	var text_color := Color(1.0, 0.8, 0.0)
	var background := Color(0.1, 0.1, 0.1)
	var border := Color(0.4, 0.2, 0.6)
	plate.configure("VIP", text_color, background, border)
	_expect("label text", "VIP", plate._label.text)
	_expect("text color", text_color, plate._label.get_theme_color(&"font_color"))
	_expect("background color", background, plate._style.bg_color)
	_expect("border color", border, plate._style.border_color)
	_expect(
		"scene text is not translated",
		Node.AUTO_TRANSLATE_MODE_DISABLED,
		plate._label.auto_translate_mode
	)
	_expect("scene text is drawn in a plain Label", true, plate._label is Label)
	_expect(
		"corner radius is half the height",
		roundi(plate.size.y * 0.5),
		plate._style.corner_radius_top_left
	)
	plate.free()


## The design's 6 px is what the player sees on screen, and the layer draws the tag
## scaled by SCALE — so the constant has to be 6.0 / SCALE nickname_ui units.
func _test_plate_gap_is_drawn_px() -> void:
	_expect_near("6 px gap as drawn", 6.0, NameplateLayer.PLATE_GAP * NameplateLayer.SCALE)


func _test_tag_floats_above_the_nametag() -> void:
	var pill := Rect2(100.0, 200.0, 220.0, 44.0)
	var tag_size := Vector2(120.0, 22.0)
	var pos := NameplateLayer._scene_tag_position(pill, tag_size, NameplateLayer.SCALE, true)
	_expect_near(
		"tag stands one gap above the pill",
		pill.position.y - NameplateLayer.PLATE_GAP * NameplateLayer.SCALE,
		pos.y + tag_size.y
	)
	_expect_near("tag is centered on the pill", pill.get_center().x, pos.x + tag_size.x * 0.5)


func _test_tag_takes_the_name_slot_without_a_nametag() -> void:
	var pill := Rect2(100.0, 200.0, 220.0, 44.0)
	var tag_size := Vector2(120.0, 22.0)
	var pos := NameplateLayer._scene_tag_position(pill, tag_size, NameplateLayer.SCALE, false)
	_expect_near(
		"nameless tag keeps the name's vertical position",
		pill.get_center().y,
		pos.y + tag_size.y * 0.5
	)
	_expect(
		"nameless tag is not parked on the pill's bottom", false, pos.y + tag_size.y >= pill.end.y
	)
	_expect_near(
		"nameless tag is centered on the pill", pill.get_center().x, pos.x + tag_size.x * 0.5
	)


## The plate is kept inside the viewport; the tag is not, and it can be wider than the pill
## it hangs off, so it needs a clamp of its own.
func _test_tag_keeps_itself_on_screen() -> void:
	var pill := Rect2(300.0, 230.0, 16.0, 44.0)
	var tag_size := Vector2(120.0, 22.0)
	var view := Vector2(320.0, 240.0)
	var pos := NameplateLayer._scene_tag_position(pill, tag_size, NameplateLayer.SCALE, true, view)
	_expect("tag's right edge stays on screen", true, pos.x + tag_size.x <= view.x)
	_expect("tag's top stays on screen", true, pos.y >= 0.0)
	_expect("tag's bottom stays on screen", true, pos.y + tag_size.y <= view.y)


## The name-only tier shrinks the plate. Reached at the tier boundary it was a 20% size
## pop on a plate that is still at full alpha there, so it has to ramp across the fade.
func _test_plate_scale_is_continuous() -> void:
	_expect_near(
		"full size up to the name-only tier",
		NameplateLayer.SCALE,
		NameplateLayer._plate_scale(NameplateLayer.TIER_NAME_END)
	)
	_expect(
		"no step across the tier boundary",
		true,
		(
			absf(
				(
					NameplateLayer._plate_scale(NameplateLayer.TIER_NAME_END + 0.01)
					- NameplateLayer.SCALE
				)
			)
			< NameplateLayer.SCALE * 0.01
		)
	)
	_expect_near(
		"name-only size once fully faded",
		NameplateLayer.SCALE * NameplateLayer.TIER_NAME_SCALE,
		NameplateLayer._plate_scale(NameplateLayer.FADE_END)
	)
	var prev := NameplateLayer._plate_scale(0.0)
	var shrinking := true
	var dist := 0.5
	while dist <= NameplateLayer.FADE_END:
		var cur := NameplateLayer._plate_scale(dist)
		shrinking = shrinking and cur <= prev
		prev = cur
		dist += 0.5
	_expect("the plate never grows as it moves away", true, shrinking)


## The placement rules read the plate's real rects: the pill is what the design counts
## (the plate's own rect starts above it, at a transparent margin) and it stays
## measurable while the plate is hidden — the own-nametag-off case, where the scene tag
## is the only thing drawn. One `await` only: the suite runs with `--quit`, which ends
## the process after the first frame, and containers sort their children on that frame.
func _async_test_real_plate_slot() -> void:
	var ui = load("res://src/decentraland_components/nickname_ui.tscn").instantiate()
	add_child(ui)
	ui.nickname = "Hanked"
	ui.tag = "1234"
	ui.size = ui.get_combined_minimum_size()
	ui.scale = Vector2(NameplateLayer.SCALE, NameplateLayer.SCALE)
	await get_tree().process_frame

	var pill: Rect2 = NameplateLayer._plate_pill(ui)
	_expect("plate has a pill", true, pill.size.x > 0.0 and pill.size.y > 0.0)
	_expect("pill top is below the plate's rect", true, pill.position.y > ui.position.y)
	_expect(
		"the name's slot is the pill's centre",
		true,
		absf(pill.get_center().y - ui.nickname_tag.get_global_rect().get_center().y) <= 1.0
	)

	var tag := _make()
	var tag_size: Vector2 = tag.size * NameplateLayer.SCALE
	var slot := NameplateLayer._scene_tag_position(pill, tag_size, NameplateLayer.SCALE, true)
	_expect_near(
		"tag bottom sits one gap above the real pill",
		NameplateLayer.PLATE_GAP * NameplateLayer.SCALE,
		pill.position.y - (slot.y + tag_size.y)
	)

	# Frame lock: the tag is an offset off the pill, so a plate that moves must carry it by
	# exactly the same delta on the same frame — no smoother, no one-frame lag.
	ui.position += Vector2(13.0, -7.0)
	var moved_pill: Rect2 = NameplateLayer._plate_pill(ui)
	var moved := NameplateLayer._scene_tag_position(
		moved_pill, tag_size, NameplateLayer.SCALE, true
	)
	var delta: Vector2 = moved - slot
	_expect_near("tag carries the plate's x delta", 13.0, delta.x)
	_expect_near("tag carries the plate's y delta", -7.0, delta.y)

	# The plate is a MarginContainer: it lays its children out on a deferred sort, so right
	# after a content change (a tier row dropped, a longer nickname) the pill would still be
	# the previous one and the tag would trail the nametag by a frame.
	var before_relayout: float = moved_pill.size.x
	ui.hash_container.visible = false
	ui.size = ui.get_combined_minimum_size()
	var relaid: Rect2 = NameplateLayer._plate_pill(ui)
	_expect("the pill is re-laid out in the same frame", true, relaid.size.x < before_relayout)
	var relaid_slot := NameplateLayer._scene_tag_position(
		relaid, tag_size, NameplateLayer.SCALE, true
	)
	_expect_near(
		"the tag is centred on the re-laid pill",
		relaid.get_center().x,
		relaid_slot.x + tag_size.x * 0.5
	)

	ui.hide()
	var hidden_pill: Rect2 = NameplateLayer._plate_pill(ui)
	_expect("a hidden plate still measures", relaid.size, hidden_pill.size)
	var pos := NameplateLayer._scene_tag_position(
		hidden_pill, tag_size, NameplateLayer.SCALE, false
	)
	_expect_near(
		"own nametag off: tag sits in the name's slot",
		hidden_pill.get_center().y,
		pos.y + tag_size.y * 0.5
	)

	# The pill is still the reference while the plate is not drawn — own nametag off, a
	# nameless NPC — and a container that is hidden stops sorting its children, so its
	# `Panel` keeps the rect of the last content the plate held. Read from there, the tag
	# centred on it drifts off the avatar whenever the content changed while hidden (the
	# profile name arriving, a chat bubble, the tier rows).
	ui.nickname = "Hanked the third of his name"
	ui.size = ui.get_combined_minimum_size()
	var grown_pill: Rect2 = NameplateLayer._plate_pill(ui)
	_expect(
		"a hidden plate's pill follows its content", true, grown_pill.size.x > hidden_pill.size.x
	)
	# nickname_ui.tscn insets the pill by 70 left / 60 right of the plate's rect.
	_expect_near(
		"the pill keeps the plate's recorded insets",
		(ui.size.x - 130.0) * NameplateLayer.SCALE,
		grown_pill.size.x
	)
	var grown_slot := NameplateLayer._scene_tag_position(
		grown_pill, tag_size, NameplateLayer.SCALE, false
	)
	_expect_near(
		"tag stays centred on the plate's pill",
		grown_slot.x + tag_size.x * 0.5,
		# Pill centre sits half the 70/60 inset difference to the right of the plate's.
		ui.position.x + (ui.size.x * 0.5 + 5.0) * NameplateLayer.SCALE
	)
	tag.free()
	ui.free()
	_finish()


func _expect(ctx: String, expected: Variant, actual: Variant) -> void:
	_checks += 1
	if expected != actual:
		_failures.append("%s: expected %s, got %s" % [ctx, expected, actual])


func _expect_near(ctx: String, expected: float, actual: float) -> void:
	_checks += 1
	if not is_equal_approx(expected, actual):
		_failures.append("%s: expected ~%f, got %f" % [ctx, expected, actual])


func _finish() -> void:
	if _checks != EXPECTED_CHECKS:
		_failures.append("ran %d checks, expected %d" % [_checks, EXPECTED_CHECKS])
	if _failures.is_empty():
		print("[test_scene_nametag] PASS")
		get_tree().quit(0)
		return
	for f in _failures:
		printerr(f)
	printerr("[test_scene_nametag] FAIL: %d case(s)" % _failures.size())
	get_tree().quit(1)
