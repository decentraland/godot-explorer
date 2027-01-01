class_name ExitButton
extends StaticButton

## Not a section: pressing it asks the navbar to open the leave-scene modal and never stays selected.
signal exit_requested


func _on_button_clicked() -> void:
	exit_requested.emit()
	Global.send_haptic_feedback()
