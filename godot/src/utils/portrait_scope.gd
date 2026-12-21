class_name PortraitScope
extends RefCounted

## Turns the app portrait for a portrait-only screen and puts back the orientation it found, so a
## screen shown over the live landscape world returns to the same world on every exit.

var _restore_landscape: bool = false


func enter() -> void:
	_restore_landscape = not Global.is_orientation_portrait()
	if _restore_landscape:
		Global.set_orientation_portrait()


## Idempotent: a screen can end through more than one path (close() and tree_exiting).
func exit() -> void:
	if not _restore_landscape:
		return
	_restore_landscape = false
	Global.set_orientation_landscape()
