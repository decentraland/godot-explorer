class_name FitButtonContainer
extends Container


func _get_minimum_size() -> Vector2:
	if not get_child_count():
		return Vector2.ZERO
	return Vector2(0, get_child(0).get_combined_minimum_size().y)


func _notification(what: int) -> void:
	if what == NOTIFICATION_TRANSLATION_CHANGED and is_node_ready():
		queue_sort()
	if what != NOTIFICATION_SORT_CHILDREN or not get_child_count():
		return
	var button: Button = get_child(0)
	var width := size.x
	if not Global.is_orientation_portrait():
		# A wrapping Button reports only its padding as minimum width, even for short text.
		var font_size := button.get_theme_font_size("font_size")
		var text_size := button.get_theme_font("font").get_string_size(
			button.tr(button.text), HORIZONTAL_ALIGNMENT_LEFT, -1, font_size
		)
		width = minf(width, text_size.x + button.get_theme_stylebox("normal").get_minimum_size().x)
	fit_child_in_rect(button, Rect2(0, 0, width, size.y))
