class_name PortraitScope
extends RefCounted

## Turns the app portrait for a portrait-only screen and puts back the orientation it found. Over a
## live world it also covers the screen with the lobby gradient (nothing of the explorer UI shows
## or takes touches) and stops drawing the 3D world with the menu's own low-processor mode, then
## gives all of it back on exit. The explorer UI is covered, never hidden: hiding the menu would
## fire its menu-closed handlers. The modals sit in their own CanvasLayers (100), above the cover.

const COVER_LAYER := 90
const BG_GRADIENT = preload("res://assets/backgrounds/gradient-background.png")

var _restore_landscape: bool = false
var _cover: CanvasLayer = null
var _restore_full_processor: bool = false
var _panel_scroll: Vector2 = Vector2.ZERO


func enter() -> void:
	_restore_landscape = not Global.is_orientation_portrait()
	if _restore_landscape:
		Global.set_orientation_portrait()
	var explorer: Explorer = Global.get_explorer()
	if explorer == null:
		return
	_panel_scroll = explorer.discover_panel.scroll_container.child_position
	_cover = CanvasLayer.new()
	_cover.layer = COVER_LAYER
	var background := TextureRect.new()
	background.texture = BG_GRADIENT
	background.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	background.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_COVERED
	background.set_anchors_preset(Control.PRESET_FULL_RECT)
	_cover.add_child(background)
	explorer.get_tree().root.add_child(_cover)
	_restore_full_processor = not Global.get_window().get_viewport().disable_3d
	if _restore_full_processor:
		GraphicSettings.apply_low_processor_mode()


## Idempotent: a screen can end through more than one path (close() and tree_exiting).
func exit() -> void:
	if _restore_full_processor:
		_restore_full_processor = false
		# Not when the world is already gone (the lobby runs in low-processor mode).
		if Global.get_explorer() != null:
			GraphicSettings.apply_full_processor_mode()
	if is_instance_valid(_cover):
		_cover.queue_free()
		_async_restore_panel_scroll(_panel_scroll)
	_cover = null
	if not _restore_landscape:
		return
	_restore_landscape = false
	Global.set_orientation_landscape()


# The panel is laid out at zero width while portrait, which clamps its scroll offset.
func _async_restore_panel_scroll(value: Vector2) -> void:
	if value == Vector2.ZERO:
		return
	var tree: SceneTree = Global.get_tree()
	for i in 4:
		await tree.process_frame
	var explorer: Explorer = Global.get_explorer()
	if explorer != null:
		var scroll: ScrollRubberContainer = explorer.discover_panel.scroll_container
		scroll.child_position = value
		scroll.velocity = Vector2.ZERO
		scroll.queue_sort()
