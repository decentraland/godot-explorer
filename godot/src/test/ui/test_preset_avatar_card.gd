extends RefCounted

const CAROUSEL = preload(
	"res://src/ui/components/molecules/preset_avatar_carousel/preset_avatar_carousel.tscn"
)

var suite_name := "preset_avatar_card"
var method_name := "test_preset_selection"
var errors: Array[String] = []
var execution_time_seconds := 0.0


func run() -> bool:
	var start := Time.get_ticks_usec()
	var carousel: PresetAvatarCarousel = CAROUSEL.instantiate()
	# Populate the real button group offline, before visibility starts the HTTP requests.
	carousel.hide()
	var tree := Engine.get_main_loop() as SceneTree
	tree.root.add_child(carousel)
	carousel._loaded = true
	var selections := []
	carousel.preset_selected.connect(func(data): selections.append(data.hair_color.r))
	var cards: Array[PresetAvatarCard] = []
	for red in [0.2, 0.8]:
		var card: PresetAvatarCard = PresetAvatarCarousel.PRESET_CARD_SCENE.instantiate()
		card.set_meta("disable_ui_sounds", true)
		card.button_group = carousel._button_group
		carousel.h_box_container_cards.add_child(card)
		var data := card._extract_preset_data({"hair": {"color": {"r": red}}})
		var cached := Promise.new()
		cached.resolve_with_data({"texture": null, "failed": false})
		card._when_resolved(cached, card._on_thumbnail_loaded.bind(data))
		cached.free()
		cards.append(card)
	carousel.show()

	var first := cards[0]
	_touch(first, true)
	_touch(first, false, 1)
	_touch(first, false, 0, true)
	_touch(first, true)
	var drag := InputEventScreenDrag.new()
	drag.position = first.get_global_rect().get_center() + Vector2(30, 0)
	first._input(drag)
	_touch(first, false)
	_touch(first, true)
	carousel.hide()
	_touch(first, false)
	carousel.show()
	_touch(first, false)
	if not selections.is_empty() or first.button_pressed:
		errors.append("A cancelled, dragged, hidden or unrelated touch selected a preset")

	for card in [first, first, cards[1], first]:
		_touch(card, true)
		_touch(card, false)
	if selections != [0.2, 0.8, 0.2] or not first.button_pressed or cards[1].button_pressed:
		errors.append("Expected one hair tint per change, got %s" % [selections])
	carousel.clear_selection()
	if first.button_pressed or selections.size() != 3:
		errors.append("Clearing a stale highlight must not apply another preset")
	var failed := Promise.new()
	failed.resolve_with_data({"texture": null, "failed": true})
	first._when_resolved(failed, first._on_thumbnail_loaded.bind(first.preset_data))
	failed.free()
	_touch(first, true)
	_touch(first, false)
	if not first.disabled or not first.preset_data.is_empty() or selections.size() != 3:
		errors.append("A placeholder must not select the previous look")

	var pending := Promise.new()
	first._when_resolved(pending, first._on_thumbnail_loaded.bind({}))
	carousel.free()
	if pending.on_resolved.has_connections():
		errors.append("Closing the carousel left a pending thumbnail callback connected")
	pending.free()
	execution_time_seconds = (Time.get_ticks_usec() - start) / 1_000_000.0
	return errors.is_empty()


func _touch(card: PresetAvatarCard, pressed: bool, index := 0, canceled := false) -> void:
	var event := InputEventScreenTouch.new()
	event.position = card.get_global_rect().get_center()
	event.index = index
	event.pressed = pressed
	event.canceled = canceled
	card._input(event)
