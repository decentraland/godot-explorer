extends StaticButton


func _get_unread_count() -> int:
	var count = 0
	return count


func _connect_update_signals() -> void:
	pass


func _on_button_clicked() -> void:
	# Same button script is used by the landscape navbar and the portrait full-screen menu switcher.
	# Landscape opens the docked side panel; portrait switches to Discover, or asks to leave the
	# world when there is one.
	var explorer: Explorer = Global.get_explorer()
	if not Global.is_orientation_portrait():
		Global.open_discover_panel.emit()
	elif explorer != null:
		Global.modal_manager.async_show_exit_scene_modal(
			explorer.discover_panel.get_scene_name(), ModalManager.EXIT_FROM_EXPLORE_MORE
		)
	else:
		Global.open_discover.emit()
	Global.send_haptic_feedback()


func _get_button_metric_name() -> String:
	return "discover"
