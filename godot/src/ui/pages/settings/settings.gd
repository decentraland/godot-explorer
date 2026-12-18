extends Control

signal request_debug_panel(enabled: bool)
signal request_pause_scenes(enabled: bool)
signal request_multiplayer_debug(enabled: bool)
signal panel_closed

enum SceneLogLevel {
	LOG = 1,
	SCENE_ERROR = 2,
	SYSTEM_ERROR = 3,
}

const _DROPDOWN_LIST_SCENE = preload(
	"res://src/ui/components/molecules/dropdown_list/dropdown_list.tscn"
)
const _SECTION_ITEM_SCENE = preload(
	"res://src/ui/components/molecules/settings_section_item/settings_section_item.tscn"
)
const CACHE_SIZE_MB: Array[int] = [1024, 2048, 4096]

# Version label font size (production). The longer staging/dev string renders 2pt smaller to fit.
const _VERSION_FONT_SIZE: int = 24

# Gap between the left section list and the content pane (landscape). The Account section adds the
# avatar preview column, so it uses a tighter gap than the other sections.
const _LAYOUT_SEPARATION_DEFAULT: int = 143
const _LAYOUT_SEPARATION_ACCOUNT: int = 70

# How far (px) the avatar's head pokes ABOVE the header's bottom edge — a slight overlap into the
# header so the head isn't strictly boxed below it.
const _ACCOUNT_AVATAR_HEAD_OVERLAP: int = 25
# Bottom inset (px): the feet lift off the preview's bottom edge, which is aligned to the Version
# label so the feet share its bottom margin.
const _ACCOUNT_AVATAR_FEET_INSET: int = 40

# Section registry / list-navigation state (see _build_section_list).
var _sections: Array = []
var _rows_by_key: Dictionary = {}
var _section_button_group: ButtonGroup = null
var _current_section_key: String = ""
# Portrait sub-mode: false = section list is shown, true = a section's content is shown
# with a back button. Landscape ignores this (list and content are always side by side).
var _portrait_detail: bool = false
var _avatar_refresh_in_flight: bool = false
var _avatar_refresh_pending: bool = false

# Scene LightSource Dev Tools controls, keyed by DclLightSourceComponent.get_light_settings() keys.
var _light_debug_checks: Dictionary = {}
var _light_max_lights_spin: SpinBox = null

# Custom profile controls (visible only when graphic_profile == PROFILE_CUSTOM).
var _custom_view_distance_row: HBoxContainer = null
var _custom_view_distance_slider: HSlider = null
var _custom_view_distance_value_label: Label = null
var _custom_particles_row: HBoxContainer = null
var _custom_particles_dropdown: DropdownList = null
var _custom_max_lights_row: HBoxContainer = null
var _custom_max_lights_spin: SpinBox = null
var _clearing_cache := false

@onready var label_title: Label = %Label_Title
@onready var hbox_layout: HBoxContainer = %HBoxContainer_Layout
@onready var texture_avatar_background: TextureRect = %TextureRect_AvatarBackground
@onready var button_version: Button = %Button_Version
@onready var header_column: VBoxContainer = %HeaderColumn

@onready var container_gameplay: VBoxContainer = %VBoxContainer_Gameplay
@onready var container_graphics: VBoxContainer = %VBoxContainer_Graphics
@onready var container_advanced: VBoxContainer = %VBoxContainer_Advanced
@onready var container_audio: VBoxContainer = %VBoxContainer_Audio
@onready var container_account: VBoxContainer = %VBoxContainer_Account
@onready var label_account_nickname: Label = %Label_AccountNickname
@onready var label_account_tag: Label = %Label_AccountTag
@onready var label_account_address: Label = %Label_AccountAddress
@onready var avatar_preview_account: AvatarPreview = %AvatarPreview_Account
## Empty placeholder column inside the scroll; the avatar preview (a sibling of the settings root,
## so it draws above the content but below modals/toasts) mirrors this column's rect.
@onready var avatar_column: Control = %Control_AvatarPreview
@onready var container_storage: VBoxContainer = %VBoxContainer_Storage
@onready var v_box_container_sections: VBoxContainer = %VBoxContainer_Sections

#Storage items:
@onready var dropdown_list_max_cache_size: DropdownList = %DropdownList_MaxCacheSize
@onready var container_language: MarginContainer = %Container_Language
@onready var dropdown_list_language: DropdownList = %DropdownList_Language
@onready var label_current_cache_value: Label = %Label_CurrentCacheValue
@onready var progress_bar_current_cache_size: ProgressBar = %ProgressBar_CurrentCacheSize
@onready var button_clear_cache: Button = %Button_ClearCache
@onready var button_clean_cache_and_reload: Button = %Button_CleanCacheAndReload

@onready
var check_button_submit_message_closes_chat: CheckButton = %CheckButton_SubmitMessageClosesChat
@onready var check_button_show_own_nametag: CheckButton = %CheckButton_ShowOwnNametag
@onready var dropdown_list_camera_mode: DropdownList = %DropdownList_CameraMode
@onready var camera_mode_warning: Control = %CameraModeWarning
@onready var check_button_hide_explorer_ui: CheckButton = %CheckButton_HideExplorerUI
@onready var check_button_hide_view_profile: CheckButton = %CheckButton_HideViewProfile
@onready var check_button_hide_world_interactions: CheckButton = %CheckButton_HideWorldInteractions
@onready var check_button_hide_player_names: CheckButton = %CheckButton_HidePlayerNames
@onready var check_button_hide_scene_ui: CheckButton = %CheckButton_HideSceneUI
@onready var hide_view_profile_row: HBoxContainer = %HideViewProfile
@onready var hide_world_interactions_row: HBoxContainer = %HideWorldInteractions
@onready var hide_scene_ui_row: HBoxContainer = %HideSceneUI
@onready var container_interface: MarginContainer = %Container_Interface
@onready var container_camera: Control = %Container_Camera
@onready var container_tutorial: Control = %Container_Tutorial

#Audio items
@onready var general_volume: SettingsSlider = %GeneralVolume
@onready var scene_volume: SettingsSlider = %SceneVolume
@onready var ui_volume: SettingsSlider = %UIVolume
@onready var music_volume: SettingsSlider = %MusicVolume
@onready var avatar_and_emotes_volume: SettingsSlider = %AvatarAndEmotesVolume
@onready var voice_chat_volume: SettingsSlider = %VoiceChatVolume
@onready var mic_amplification: SettingsSlider = %MicAmplification

# Dynamic graphics toggle
@onready var dynamic_graphics_container: HBoxContainer = %DynamicGraphics
@onready var check_button_dynamic_graphics: CheckButton = %CheckButton_DynamicGraphics

# Dynamic skybox toggle
@onready var dynamic_skybox: HBoxContainer = %DynamicSkybox
@onready var check_button_dynamic_skybox: CheckButton = %CheckButton_DynamicSkybox

#Advanced items:
@onready var content_scroll_container: ScrollContainer = %ContentScrollContainer
@onready var line_edit_custom_preview_url: LineEditCustom = %LineEditCustom_WebSocket
@onready var process_tick_quota: SettingsSlider = %ProcessTickQuota
@onready var check_button_raycast_debugger: CheckButton = %CheckButton_RaycastDebugger
@onready var check_button_show_interactable_area: CheckButton = %CheckButton_ShowInteractableArea
@onready var check_button_multiplayer_debug: CheckButton = %CheckButton_MultiplayerDebug
@onready var dropdown_list_realm: DropdownList = %DropdownList_Realm

@onready var button_back: Button = %Button_Back
@onready var panel_content: Control = %Panel_Content
@onready var label_version: Label = %Label_Version
@onready var section_buttons_container: VBoxContainer = %VBoxContainer_SectionButtons
@onready var scroll_sections: ScrollContainer = %ScrollContainer_Sections
@onready var container_help_support: Control = %VBoxContainer_HelpSupport
@onready var dropdown_list_graphic_profiles: DropdownList = %DropdownList_GraphicProfiles
@onready var dropdown_list_custom_skybox: DropdownList = %DropdownList_CustomSkybox

@onready var button_sign_out: CustomButton = %CustomButton_SignOut
@onready var margin_container_content: MarginContainer = %MarginContainer_Content
@onready var margin_container_list: MarginContainer = %MarginContainer_List


func _ready():
	UiSounds.install_audio_recusirve(self)
	_build_section_list()
	button_back.pressed.connect(_on_back_pressed)
	Global.scene_fetcher.report_scene_load.connect(_update_reload_button.unbind(3))
	_refresh_version_label()
	# The version row is a Button with a copy icon: tapping it copies the version string.
	button_version.pressed.connect(_on_version_copy_pressed)

	_setup_account_section()

	# Preview URL: release focus when clicking outside, keep visible when keyboard opens, connect button
	line_edit_custom_preview_url.custom_focus_entered.connect(
		_on_line_edit_preview_url_focus_entered
	)
	line_edit_custom_preview_url.button_pressed.connect(_on_button_connect_preview_pressed)

	# general
	check_button_submit_message_closes_chat.button_pressed = (
		Global.get_config().submit_message_closes_chat
	)
	check_button_show_own_nametag.button_pressed = Global.get_config().show_own_nametag
	_populate_camera_mode_items()
	dropdown_list_camera_mode.item_selected.connect(_on_dropdown_list_camera_mode_item_selected)
	_refresh_camera_mode_row()
	# Keep the camera dropdown in sync with runtime changes (scene locks the mode / forces
	# cinematic, or the other Settings instance toggles it) — both instances listen globally.
	if not Global.camera_mode_set.is_connected(_on_camera_mode_set):
		Global.camera_mode_set.connect(_on_camera_mode_set)
	if not Global.camera_mode_block_changed.is_connected(_on_camera_mode_block_changed):
		Global.camera_mode_block_changed.connect(_on_camera_mode_block_changed)

	if not Global.session_hide_ui_toggle_sync.is_connected(_on_session_hide_ui_toggle_sync):
		Global.session_hide_ui_toggle_sync.connect(_on_session_hide_ui_toggle_sync)
	if not Global.session_hide_ui_options_sync.is_connected(_on_session_hide_ui_options_sync):
		Global.session_hide_ui_options_sync.connect(_on_session_hide_ui_options_sync)
	_refresh_hide_explorer_ui_row()

	_setup_language_dropdown()

	_populate_cache_size_items()
	var cache_index := clampi(Global.get_config().max_cache_size, 0, CACHE_SIZE_MB.size() - 1)
	dropdown_list_max_cache_size.select(cache_index)
	progress_bar_current_cache_size.max_value = CACHE_SIZE_MB[cache_index]
	dropdown_list_max_cache_size.item_selected.connect(
		_on_dropdown_list_max_cache_size_item_selected
	)

	# graphic
	_populate_graphic_profile_items()
	_setup_dynamic_graphics()
	_update_dynamic_graphics_status()
	_setup_impostor_benchmark_button()
	_setup_streak_debug_button()
	_setup_fast_day_cycle_toggle()
	_setup_light_debug_controls()
	_setup_custom_profile_controls()
	refresh_graphic_settings()

	_populate_skybox_items()

	if Global.get_config().dynamic_skybox:
		check_button_dynamic_skybox.button_pressed = true
		dropdown_list_custom_skybox.select(-1)
	else:
		check_button_dynamic_skybox.button_pressed = false
		var current_skybox_time: int = Global.get_config().skybox_time
		for k in range(GraphicSettings.SKYBOX_TIME_NAMES.size()):
			if GraphicSettings.SKYBOX_TIME_NAMES[k].secs == current_skybox_time:
				dropdown_list_custom_skybox.select(k)
				break

	# volume
	general_volume.value = Global.get_config().audio_general_volume
	scene_volume.value = Global.get_config().audio_scene_volume
	voice_chat_volume.value = Global.get_config().audio_voice_chat_volume
	ui_volume.value = Global.get_config().audio_ui_volume
	music_volume.value = Global.get_config().audio_music_volume
	avatar_and_emotes_volume.value = Global.get_config().audio_avatar_and_emotes_volume
	mic_amplification.value = Global.get_config().audio_mic_amplification

	refresh_values()

	# Dev Tools
	dropdown_list_realm.add_item("mannakia.dcl.eth", 0)
	dropdown_list_realm.add_item("http://127.0.0.1:8000", 1)
	dropdown_list_realm.add_item("https://sdk-test-scenes.decentraland.org", 2)
	dropdown_list_realm.add_item(
		"https://sdk-team-cdn.decentraland.org/ipfs/goerli-plaza-main-latest", 3
	)
	dropdown_list_realm.add_item("https://peer.decentraland.org", 4)
	dropdown_list_realm.add_item(
		"https://sdk-team-cdn.decentraland.org/ipfs/streaming-world-main", 5
	)
	dropdown_list_realm.add_item("https://peer.decentraland.org", 6)
	dropdown_list_realm.add_item("shibu.dcl.eth", 7)
	dropdown_list_realm.add_item(
		"https://leanmendoza.github.io/mannakia-dcl-scene/mannakia-dcl-scene", 8
	)
	dropdown_list_realm.add_item("https://sdilauro.github.io/dae-unit-tests/dae-unit-tests", 9)
	dropdown_list_realm.add_item("https://realm-provider.decentraland.org/main", 10)

	Global.connect("sdk_skybox_time_active_changed", _on_sdk_skybox_time_active_changed)
	_on_sdk_skybox_time_active_changed(Global.sdk_skybox_time_active)

	if label_title.label_settings:
		label_title.label_settings = label_title.label_settings.duplicate()
	resized.connect(_on_resized)
	if not Global.orientation_changed.is_connected(_on_orientation_changed):
		Global.orientation_changed.connect(_on_orientation_changed)
	_on_resized()
	_select_section(_default_section_key(), false)


func _on_resized() -> void:
	_apply_layout(Global.is_orientation_portrait())


func _on_orientation_changed(_is_portrait: bool) -> void:
	_apply_layout(Global.is_orientation_portrait())
	_update_avatar_background()
	# Rows toggle only in landscape (they flip toggle_mode with orientation). Re-assert the
	# current selection so the active section stays highlighted after rotating to landscape.
	if not Global.is_orientation_portrait():
		var row: SettingsSectionItem = _rows_by_key.get(_current_section_key)
		if is_instance_valid(row):
			row.set_pressed_no_signal(true)
			row.refresh_weight()
		# The account avatar preview is landscape-only; load it now that it's visible.
		_async_refresh_account_avatar()
		_position_account_avatar.call_deferred()


func _apply_layout(is_orientation_portrait: bool) -> void:
	var dropdown_max: int = 3
	var button_h: int = 74
	var button_font_size: int = 24
	var sign_out_icon_size: int = 28
	# Regular outlined variation (16px corner radius) in both orientations — the design no longer
	# uses the compact small variant.
	var button_theme_variation: String = "SecondaryOutlinedButton"
	var margin_container_content_top: int = 0
	var section_list_h_margin: int = 12
	label_title.label_settings.font_size = 44

	if is_orientation_portrait:
		margin_container_content_top = 28
		section_list_h_margin = 0
		label_title.label_settings.font_size = 48
		dropdown_max = 5
		button_h = 96
		button_font_size = 30
		sign_out_icon_size = 32

	for button: Button in [button_clear_cache, button_clean_cache_and_reload]:
		button.custom_minimum_size.y = button_h
		button.theme_type_variation = (
			button_theme_variation if is_orientation_portrait else "SecondaryMediumOutlined"
		)
		button.add_theme_font_size_override("font_size", button_font_size)
	var description := (
		preload("res://assets/themes/description_settings.tres")
		if is_orientation_portrait
		else preload("res://src/ui/pages/settings/cache_description.tres")
	)
	%Label_CleanCacheDescription.label_settings = description
	%Label_CleanCacheAndReloadDescription.label_settings = description
	button_sign_out.custom_minimum_size.y = button_h
	button_sign_out.theme_type_variation = button_theme_variation
	button_sign_out.add_theme_font_size_override("font_size", button_font_size)
	button_sign_out.icon_size = sign_out_icon_size

	for node in find_children("*", "DropdownList", true, false):
		node.max_visible_items = dropdown_max

	margin_container_content.add_theme_constant_override("margin_top", margin_container_content_top)
	margin_container_list.add_theme_constant_override("margin_left", section_list_h_margin)
	margin_container_list.add_theme_constant_override("margin_right", section_list_h_margin)
	_apply_nav_layout(is_orientation_portrait)


## List (left menu) vs content (right pane) visibility. Landscape shows both side by side;
## portrait shows one at a time (master-detail) driven by _portrait_detail.
func _apply_nav_layout(is_orientation_portrait: bool) -> void:
	if is_orientation_portrait:
		# Portrait: the list is the only visible pane, so let it expand to the full width.
		margin_container_list.visible = not _portrait_detail
		panel_content.visible = _portrait_detail
		margin_container_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	else:
		# Landscape: list docks left at its own custom_minimum_size; content takes the rest.
		margin_container_list.visible = true
		panel_content.visible = true
		margin_container_list.size_flags_horizontal = Control.SIZE_FILL
	_update_header()


## The single persistent header shows "Settings" on the section list (and in landscape, where the
## list stays visible), and "< {section}" in the portrait detail view. Its back button returns to
## the list in portrait detail, and closes the menu otherwise.
func _update_header() -> void:
	var portrait: bool = Global.is_orientation_portrait()
	var in_detail: bool = portrait and _portrait_detail
	# The title is portrait-only — landscape uses the always-visible section list for context, so
	# there's nothing to compute or show there. Driven by Global (not a window-size heuristic).
	label_title.visible = portrait
	if portrait:
		var title_key: String = "SETTINGS_SETTINGS"
		if in_detail:
			var section: Dictionary = _find_section(_current_section_key)
			if not section.is_empty():
				title_key = section["title_key"]
		label_title.text = tr(title_key)
	# Back button: returns to the list in portrait detail, closes the menu in landscape.
	button_back.visible = in_detail or not portrait


func refresh_graphic_settings():
	var graphic_profile = Global.get_config().graphic_profile
	dropdown_list_graphic_profiles.select(graphic_profile)
	_sync_light_controls_for_profile()
	_sync_custom_profile_controls()


func show_control(control: Control):
	for child in v_box_container_sections.get_children():
		if child is GuestUpgradeCard:
			continue
		child.hide()
	control.show()
	content_scroll_container.scroll_vertical = 0


func _default_section_key() -> String:
	if _sections.is_empty():
		return ""
	return _sections[0]["key"]


func _find_section(key: String) -> Dictionary:
	for section in _sections:
		if section["key"] == key:
			return section
	return {}


## Build the section registry and the left-menu rows. Order matches the design; Developer is
## appended outside production or for a tester wallet (FeatureFlags.dev_tools_enabled). Rows
## share a ButtonGroup so exactly one stays highlighted.
## Section title keys live in the data table below, invisible to the i18n scanner:
# i18n-keys: SETTINGS_GRAPHICS, SETTINGS_AUDIO, SETTINGS_GAMEPLAY, SETTINGS_LANGUAGE_SECTION
# i18n-keys: SETTINGS_ACCOUNT, SETTINGS_HELP_SUPPORT, SETTINGS_STORAGE, SETTINGS_DEV_TOOLS
# i18n-keys: SETTINGS_SETTINGS
func _build_section_list() -> void:
	_section_button_group = ButtonGroup.new()
	_sections = [
		{"key": "graphics", "title_key": "SETTINGS_GRAPHICS", "container": container_graphics},
		{"key": "audio", "title_key": "SETTINGS_AUDIO", "container": container_audio},
		{"key": "gameplay", "title_key": "SETTINGS_GAMEPLAY", "container": container_gameplay},
	]
	# Language only when the picker is actually usable (>= 2 locales, and offered in this build) —
	# otherwise _setup_language_dropdown() hides the empty section and the row would open a blank panel.
	if (
		LocaleSettings.selectable_locales().size() >= 2
		and LocaleSettings.is_language_picker_available()
	):
		(
			_sections
			. append(
				{
					"key": "language",
					"title_key": "SETTINGS_LANGUAGE_SECTION",
					"container": container_language,
				}
			)
		)
	(
		_sections
		. append_array(
			[
				{"key": "account", "title_key": "SETTINGS_ACCOUNT", "container": container_account},
				{
					"key": "help_support",
					"title_key": "SETTINGS_HELP_SUPPORT",
					"container": container_help_support,
				},
				{"key": "storage", "title_key": "SETTINGS_STORAGE", "container": container_storage},
			]
		)
	)
	if Global.feature_flags.dev_tools_enabled():
		_sections.append(
			{"key": "developer", "title_key": "SETTINGS_DEV_TOOLS", "container": container_advanced}
		)

	for child in section_buttons_container.get_children():
		child.queue_free()
	_rows_by_key.clear()

	for section in _sections:
		var row: SettingsSectionItem = _SECTION_ITEM_SCENE.instantiate()
		section_buttons_container.add_child(row)
		row.section_key = section["key"]
		row.title_key = section["title_key"]
		row.button_group = _section_button_group
		row.pressed.connect(_on_section_row_pressed.bind(section["key"]))
		_rows_by_key[section["key"]] = row


func _on_section_row_pressed(key: String) -> void:
	_select_section(key, true)


## Show a section's content, update the highlighted row and (in portrait) switch to the detail
## view. user_initiated=false is used for the default selection when the panel is shown, so it
## does not force the portrait detail view (portrait should open on the section list).
func _select_section(key: String, user_initiated: bool) -> void:
	var section: Dictionary = _find_section(key)
	if section.is_empty():
		return
	_current_section_key = key
	show_control(section["container"])
	_update_avatar_background()

	# Tighter list↔content gap for Account (it adds the avatar preview column).
	var layout_separation: int = (
		_LAYOUT_SEPARATION_ACCOUNT if key == "account" else _LAYOUT_SEPARATION_DEFAULT
	)
	hbox_layout.add_theme_constant_override("separation", layout_separation)

	var row: SettingsSectionItem = _rows_by_key.get(key)
	if is_instance_valid(row) and row.toggle_mode and not row.button_pressed:
		row.set_pressed_no_signal(true)

	# set_pressed_no_signal and the ButtonGroup's silent deselect don't emit `toggled`, so refresh
	# every row's font weight (bold when selected, medium otherwise) here.
	for r in _rows_by_key.values():
		if is_instance_valid(r):
			r.refresh_weight()

	match key:
		"account":
			_refresh_account_header()
			_async_refresh_account_avatar()
			_position_account_avatar.call_deferred()
		"gameplay":
			_refresh_hide_explorer_ui_row()
			_refresh_camera_mode_row()
		"developer":
			var explorer = Global.get_explorer()
			if is_instance_valid(explorer):
				check_button_show_interactable_area.set_pressed_no_signal(
					explorer.show_interactable_area
				)
			_sync_light_controls_for_profile()

	if Global.is_orientation_portrait() and user_initiated:
		_portrait_detail = true
	_apply_nav_layout(Global.is_orientation_portrait())


## The persistent header's back button: in the portrait detail view it returns to the section
## list; otherwise (portrait list top-level, or landscape) it closes the whole menu — Settings is
## a menu screen — returning to the game.
func _on_back_pressed() -> void:
	if Global.is_orientation_portrait() and _portrait_detail:
		_portrait_detail = false
		_apply_nav_layout(true)
	else:
		Global.close_menu.emit()


func _unhandled_input(event: InputEvent) -> void:
	# Release LineEdit focus when tapping outside so virtual keyboard closes
	if not is_visible_in_tree():
		return
	if not line_edit_custom_preview_url.has_focus():
		return
	var pos: Vector2
	if event is InputEventMouseButton and event.pressed:
		pos = event.global_position
	elif event is InputEventScreenTouch and event.pressed:
		pos = event.position
	else:
		return
	if not line_edit_custom_preview_url.get_global_rect().has_point(pos):
		line_edit_custom_preview_url.release_focus()


# gdlint:ignore = async-function-name
func _on_line_edit_preview_url_focus_entered() -> void:
	# After a short delay (keyboard opening), scroll so the LineEdit stays visible
	await get_tree().create_timer(0.35).timeout
	if (
		not is_instance_valid(line_edit_custom_preview_url)
		or not line_edit_custom_preview_url.has_focus()
	):
		return
	var content_node: Control = content_scroll_container.get_child(0)
	var scroll_y: float = content_scroll_container.scroll_vertical
	var view_h: float = content_scroll_container.size.y
	var line_edit_global_top: float = line_edit_custom_preview_url.global_position.y
	var content_global_top: float = content_node.global_position.y
	var line_edit_y_in_content: float = line_edit_global_top - content_global_top + scroll_y
	var line_edit_h: float = line_edit_custom_preview_url.size.y
	var padding: float = 20.0
	if line_edit_y_in_content < scroll_y + padding:
		content_scroll_container.scroll_vertical = int(maxf(0, line_edit_y_in_content - padding))
	elif line_edit_y_in_content + line_edit_h > scroll_y + view_h - padding:
		var v_bar = content_scroll_container.get_v_scroll_bar()
		var max_scroll: float = v_bar.max_value if v_bar else 0.0
		content_scroll_container.scroll_vertical = int(
			minf(max_scroll, line_edit_y_in_content + line_edit_h - view_h + padding)
		)


func _on_button_clear_cache_pressed() -> void:
	_async_clear_cache(false)


func _on_button_clean_cache_and_reload_pressed() -> void:
	_async_clear_cache(true)


func _async_clear_cache(reload_scene: bool) -> void:
	if _clearing_cache:
		return
	_clearing_cache = true
	var button := button_clean_cache_and_reload if reload_scene else button_clear_cache
	var title := button.text
	button.text = "SETTINGS_CLEANING_CACHE"
	button.get_parent().queue_sort()
	button_clear_cache.disabled = true
	button_clean_cache_and_reload.disabled = true
	if reload_scene:
		await Global.scene_fetcher.async_clean_cache_and_reload()
	else:
		await PromiseUtils.async_awaiter(Global.content_provider.clear_cache_folder())
	button.text = title
	button.get_parent().queue_sort()
	_clearing_cache = false
	_update_current_cache_size()


func _on_checkbox_fps_toggled(button_pressed):
	Global.get_config().show_fps = button_pressed


func refresh_values():
	process_tick_quota.value = Global.get_config().process_tick_quota_ms
	if is_instance_valid(Global.raycast_debugger):
		check_button_raycast_debugger.set_pressed_no_signal(true)
	if is_instance_valid(Global.comms):
		check_button_multiplayer_debug.set_pressed_no_signal(Global.comms.get_multiplayer_debug())


func _on_button_connect_preview_pressed():
	var url = line_edit_custom_preview_url.get_text()
	Global.scene_fetcher.set_preview_url(url)


func _on_h_slider_mic_amplification_value_changed(value):
	Global.get_config().audio_mic_amplification = value
	AudioSettings.apply_mic_amplification_settings()
	Global.get_config().save_to_settings_file()


func _on_h_slider_ui_volume_value_changed(value):
	Global.get_config().audio_ui_volume = value
	AudioSettings.apply_ui_volume_settings()
	Global.get_config().save_to_settings_file()


func _on_h_slider_voice_chat_volume_value_changed(value):
	Global.get_config().audio_voice_chat_volume = value
	AudioSettings.apply_voice_chat_volume_settings()
	Global.get_config().save_to_settings_file()


func _on_h_slider_scene_volume_value_changed(value):
	Global.get_config().audio_scene_volume = value
	AudioSettings.apply_scene_volume_settings()
	Global.get_config().save_to_settings_file()


func _on_h_slider_general_volume_value_changed(value):
	Global.get_config().audio_general_volume = value
	AudioSettings.apply_general_volume_settings()
	Global.get_config().save_to_settings_file()


func _on_h_slider_music_volume_value_changed(value):
	Global.get_config().audio_music_volume = value
	AudioSettings.apply_music_volume_settings()
	Global.get_config().save_to_settings_file()


func _setup_language_dropdown() -> void:
	# Only worth showing once there is something to choose between: a locale joins
	# SUPPORTED_LOCALES only when its catalogue is complete (see unity-explorer#270). Non-production
	# builds also offer the QA pseudolocale.
	var supported := LocaleSettings.selectable_locales()
	if supported.size() < 2 or not LocaleSettings.is_language_picker_available():
		# The whole section, not just the dropdown: hiding the DropdownList alone leaves the
		# "LANGUAGE" header behind with nothing under it.
		container_language.hide()
		return

	# item_selected is wired in the scene, like the other scene-declared dropdowns
	# (GraphicProfiles / CustomSkybox / Realm). Connecting here too raised
	# "Signal 'item_selected' is already connected" on every Settings open.
	_populate_language_dropdown()


func _populate_language_dropdown() -> void:
	var supported := LocaleSettings.selectable_locales()
	# Not resolve_locale(): it deliberately maps the pseudolocale to "en", so reopening Settings
	# would show "English" selected while pseudolocalization was still active.
	var configured: String = Global.get_config().locale
	var current: String = configured if configured in supported else LocaleSettings.resolve_locale()
	for i in supported.size():
		dropdown_list_language.add_item(LocaleSettings.get_display_name(supported[i]), i)
	dropdown_list_language.select(maxi(supported.find(current), 0))


func _on_dropdown_list_language_item_selected(index: int) -> void:
	var supported := LocaleSettings.selectable_locales()
	if index < 0 or index >= supported.size():
		return
	LocaleSettings.set_locale(supported[index])


func _on_dropdown_list_max_cache_size_item_selected(index: int) -> void:
	Global.get_config().max_cache_size = index
	GeneralSettings.apply_max_cache_size()
	progress_bar_current_cache_size.max_value = CACHE_SIZE_MB[index]
	_update_current_cache_size()
	Global.get_config().save_to_settings_file()


func _update_current_cache_size():
	var current_size_mb = roundf(
		float(Global.content_provider.get_cache_folder_total_size()) / 1000.0 / 1000.0
	)
	if current_size_mb >= 1024.0:
		label_current_cache_value.text = (TranslationKey.new("SETTINGS_CACHE_SIZE_GB").format(
			{"size": LocaleFormat.number(current_size_mb / 1024.0, 1)}
		))
	elif current_size_mb > 0.0:
		label_current_cache_value.text = (TranslationKey.new("SETTINGS_CACHE_SIZE_MB").format(
			{"size": LocaleFormat.number(current_size_mb, 1)}
		))
	else:
		label_current_cache_value.text = (TranslationKey.new("SETTINGS_CACHE_SIZE_MB").format(
			{"size": LocaleFormat.number(0, 1)}
		))
	progress_bar_current_cache_size.value = current_size_mb
	button_clear_cache.disabled = _clearing_cache or current_size_mb == 0
	_update_reload_button()


func _update_reload_button() -> void:
	if container_storage.is_visible_in_tree():
		button_clean_cache_and_reload.disabled = (
			_clearing_cache or Global.scene_fetcher.get_cold_reload_scene() == null
		)


func _on_container_storage_visibility_changed():
	if not is_node_ready():
		return
	_update_current_cache_size()


func _on_sdk_skybox_time_active_changed(is_active: bool) -> void:
	check_button_dynamic_skybox.disabled = is_active
	dropdown_list_custom_skybox.disabled = is_active or check_button_dynamic_skybox.button_pressed


func _on_check_button_dynamic_skybox_toggled(toggled_on: bool) -> void:
	if Global.sdk_skybox_time_active:
		check_button_dynamic_skybox.set_pressed_no_signal(not toggled_on)
		return
	dropdown_list_custom_skybox.disabled = toggled_on
	if toggled_on:
		dropdown_list_custom_skybox.select(-1)
	else:
		dropdown_list_custom_skybox.select(3)
		_on_dropdown_list_custom_skybox_item_selected(3)
	if Global.get_config().dynamic_skybox != toggled_on:
		Global.get_config().dynamic_skybox = toggled_on
		Global.get_config().save_to_settings_file()


func _on_check_button_submit_message_closes_chat_toggled(toggled_on: bool) -> void:
	if Global.get_config().submit_message_closes_chat != toggled_on:
		Global.get_config().submit_message_closes_chat = toggled_on
		Global.get_config().save_to_settings_file()


func _on_check_button_show_own_nametag_toggled(toggled_on: bool) -> void:
	if Global.get_config().show_own_nametag == toggled_on:
		return
	Global.get_config().show_own_nametag = toggled_on
	Global.get_config().save_to_settings_file()
	var player = Global.scene_runner.player_avatar_node if Global.scene_runner else null
	if is_instance_valid(player):
		player.refresh_nametag_visibility()


# Camera mode (first/third person) is runtime-only state, not persisted config: the
# dropdown just drives Global.set_camera_mode(), reusing the logic the removed HUD
# camera button used. The camera only exists inside the explorer; before entering a
# place there is nothing to switch and Global.set_camera_mode() would be lost (player.gd
# forces THIRD_PERSON on spawn), leaving the dropdown out of sync. So hide the whole row
# until we're in the explorer, matching the Hide-UI section. When a scene locks the mode
# or forces cinematic the dropdown is disabled and the "set by the creator" warning shows.
func _refresh_camera_mode_row() -> void:
	var in_explorer: bool = is_instance_valid(Global.get_explorer())
	container_camera.visible = in_explorer
	if not in_explorer:
		return
	var locked: bool = (
		Global.camera_mode_blocked or Global.current_camera_mode == Global.CameraMode.CINEMATIC
	)
	dropdown_list_camera_mode.disabled = locked
	camera_mode_warning.visible = locked
	var first_person: bool = Global.current_camera_mode == Global.CameraMode.FIRST_PERSON
	dropdown_list_camera_mode.select(
		Global.CameraMode.FIRST_PERSON if first_person else Global.CameraMode.THIRD_PERSON
	)


func _on_dropdown_list_camera_mode_item_selected(index: int) -> void:
	if not is_instance_valid(Global.get_explorer()) or Global.camera_mode_blocked:
		_refresh_camera_mode_row()
		return
	var mode: Global.CameraMode = (
		Global.CameraMode.FIRST_PERSON
		if index == Global.CameraMode.FIRST_PERSON
		else Global.CameraMode.THIRD_PERSON
	)
	Global.set_camera_mode(mode)


func _on_camera_mode_set(_camera_mode: Global.CameraMode) -> void:
	_refresh_camera_mode_row()


func _on_camera_mode_block_changed(_blocked: bool) -> void:
	_refresh_camera_mode_row()


func _on_check_button_hide_explorer_ui_toggled(toggled_on: bool) -> void:
	Global.metrics.track_click_button("HIDE_UI", "SETTINGS", "")
	var explorer = Global.get_explorer()
	if is_instance_valid(explorer):
		explorer.set_hide_main_hud_from_settings(toggled_on)
	_update_hide_ui_sub_toggles(toggled_on)


func _on_check_button_hide_view_profile_toggled(toggled_on: bool) -> void:
	var explorer = Global.get_explorer()
	if is_instance_valid(explorer):
		explorer.set_hide_view_profile(toggled_on)


func _on_check_button_hide_world_interactions_toggled(toggled_on: bool) -> void:
	var explorer = Global.get_explorer()
	if is_instance_valid(explorer):
		explorer.set_hide_world_interactions(toggled_on)


func _on_check_button_hide_player_names_toggled(toggled_on: bool) -> void:
	var explorer = Global.get_explorer()
	if is_instance_valid(explorer):
		explorer.set_hide_player_names(toggled_on)


func _on_check_button_hide_scene_ui_toggled(toggled_on: bool) -> void:
	var explorer = Global.get_explorer()
	if is_instance_valid(explorer):
		explorer.set_hide_scene_ui(toggled_on)


func _on_session_hide_ui_toggle_sync(pressed: bool) -> void:
	check_button_hide_explorer_ui.set_pressed_no_signal(pressed)
	_update_hide_ui_sub_toggles(pressed)


func _on_session_hide_ui_options_sync(
	hide_view_profile: bool, hide_interactions: bool, hide_labels: bool, hide_scene_ui: bool
) -> void:
	check_button_hide_view_profile.set_pressed_no_signal(hide_view_profile)
	check_button_hide_world_interactions.set_pressed_no_signal(hide_interactions)
	check_button_hide_player_names.set_pressed_no_signal(hide_labels)
	check_button_hide_scene_ui.set_pressed_no_signal(hide_scene_ui)


func _update_hide_ui_sub_toggles(hide_ui_on: bool) -> void:
	# Hide Player Names is independent of the master toggle: never disabled or dimmed here.
	check_button_hide_view_profile.disabled = not hide_ui_on
	check_button_hide_world_interactions.disabled = not hide_ui_on
	check_button_hide_scene_ui.disabled = not hide_ui_on
	hide_view_profile_row.modulate.a = 1.0 if hide_ui_on else 0.5
	hide_world_interactions_row.modulate.a = 1.0 if hide_ui_on else 0.5
	hide_scene_ui_row.modulate.a = 1.0 if hide_ui_on else 0.5


func _refresh_hide_explorer_ui_row() -> void:
	var explorer = Global.get_explorer()
	var in_explorer := is_instance_valid(explorer)
	container_interface.visible = in_explorer
	container_tutorial.visible = in_explorer
	if in_explorer:
		var hide_on = explorer.is_session_hide_main_hud()
		check_button_hide_explorer_ui.set_pressed_no_signal(hide_on)
		check_button_hide_view_profile.set_pressed_no_signal(
			explorer.is_session_hide_view_profile()
		)
		check_button_hide_world_interactions.set_pressed_no_signal(
			explorer.is_session_hide_world_interactions()
		)
		check_button_hide_player_names.set_pressed_no_signal(
			explorer.is_session_hide_player_names()
		)
		check_button_hide_scene_ui.set_pressed_no_signal(explorer.is_session_hide_scene_ui())
		_update_hide_ui_sub_toggles(hide_on)
	else:
		check_button_hide_explorer_ui.set_pressed_no_signal(false)
		check_button_hide_view_profile.set_pressed_no_signal(true)
		check_button_hide_world_interactions.set_pressed_no_signal(true)
		check_button_hide_player_names.set_pressed_no_signal(false)
		check_button_hide_scene_ui.set_pressed_no_signal(true)
		_update_hide_ui_sub_toggles(false)


func _exit_tree() -> void:
	if Global.session_hide_ui_toggle_sync.is_connected(_on_session_hide_ui_toggle_sync):
		Global.session_hide_ui_toggle_sync.disconnect(_on_session_hide_ui_toggle_sync)
	if Global.session_hide_ui_options_sync.is_connected(_on_session_hide_ui_options_sync):
		Global.session_hide_ui_options_sync.disconnect(_on_session_hide_ui_options_sync)
	if Global.camera_mode_set.is_connected(_on_camera_mode_set):
		Global.camera_mode_set.disconnect(_on_camera_mode_set)
	if Global.camera_mode_block_changed.is_connected(_on_camera_mode_block_changed):
		Global.camera_mode_block_changed.disconnect(_on_camera_mode_block_changed)
	if Global.orientation_changed.is_connected(_on_orientation_changed):
		Global.orientation_changed.disconnect(_on_orientation_changed)


func _on_button_delete_account_pressed() -> void:
	Global.delete_account.emit()


func _on_button_replay_tutorial_pressed() -> void:
	if Global.metrics != null:
		Global.metrics.track_click_button("replay_tutorial", "SETTINGS", "")
	Global.close_menu.emit()
	Global.set_orientation_landscape()
	Global.ftue_tutorial_coordinator.start_replay()


func _on_button_show_reward_modal_pressed() -> void:
	# Dev Tools shortcut: preview the wearable claim modal without doing a full email upgrade.
	Global.modal_manager.async_show_reward_modal(RewardCampaigns.CAMPAIGNS["MobilePet"])


func _on_button_test_notification_pressed() -> void:
	# Test notification with emojis and accents in both title and body
	# This will test if iOS can display both correctly
	var test_title = "🎉 Notificación de Prueba 🎉"
	var test_body = "Esta es una notificación de prueba con emojis 🚀 y acentos: áéíóú ÁÉÍÓÚ ñ Ñ"
	var notification_id = "test_notification_" + str(Time.get_unix_time_from_system())
	var delay_seconds = 5  # Show notification in 5 seconds

	if NotificationsManager.schedule_local_notification(
		notification_id, test_title, test_body, delay_seconds
	):
		print(
			(
				"Test notification scheduled: id=%s, title=%s, body=%s"
				% [notification_id, test_title, test_body]
			)
		)
		print(
			"Expected: Emojis and accents should be preserved. If they show as symbols, enable sanitization."
		)
	else:
		printerr("Failed to schedule test notification")


## Opens the native bug report form (issue #2652). Replaces the old Google Form
## deep link, which required an external browser and a Google sign-in to attach
## images — the reason it was removed.
func _on_button_report_bug_pressed() -> void:
	_async_open_bug_report()


func _async_open_bug_report() -> void:
	# The screenshot was captured when this panel opened, so it shows the game
	# rather than Settings — see BugReportCapture.
	var modal := await Global.modal_manager.async_show_bug_report_modal(
		BugReportCapture.latest_jpeg()
	)
	if not is_instance_valid(modal):
		return
	modal.submitted.connect(_async_on_bug_report_submitted)
	modal.failed.connect(_on_bug_report_failed)


func _async_on_bug_report_submitted(_ticket_id: String) -> void:
	await Global.modal_manager.async_show_bug_report_success_modal()


func _on_bug_report_failed(message: String) -> void:
	# The message is a proxy/transport error, not something a player can act on,
	# so it goes to the log while the toast stays generic.
	push_warning("Bug report failed: %s" % message)
	# tr() on both: strings passed as function arguments are invisible to
	# extract_strings.py, so a raw literal here ships English on every locale and
	# CI cannot catch it (PR #2779 review).
	NotificationsManager.show_system_toast(
		tr("TOAST_BUG_REPORT_FAILED_TITLE"),
		tr("COMMON_SOMETHING_WENT_WRONG_RETRY"),
		"system",
		"alert"
	)


func _on_button_open_user_data_pressed() -> void:
	var user_data_path = OS.get_user_data_dir()
	print("Opening user data folder: ", user_data_path)

	# On mobile, we can't open the file explorer directly, so we copy the path to clipboard
	if Global.is_mobile():
		DisplayServer.clipboard_set(user_data_path)
		print("User data path copied to clipboard: ", user_data_path)
	else:
		# On desktop (Windows, macOS, Linux), open the file explorer
		OS.shell_open(user_data_path)


func _on_button_report_content_pressed() -> void:
	ReportContentHelper.open_form()


func _setup_impostor_benchmark_button() -> void:
	# Benchmark scene fetches 200 catalyst profiles and runs a 30s+ stress
	# pass — gate it behind the developer tab so end users don't trip it
	# from the graphics tab.
	if not Global.feature_flags.dev_tools_enabled():
		return
	var bench_button := Button.new()
	bench_button.name = "Button_RunImpostorBenchmark"
	bench_button.text = tr("SETTINGS_RUN_AVATAR_IMPOSTOR_BENCHMARK")
	bench_button.pressed.connect(
		func() -> void:
			get_tree().change_scene_to_file("res://src/tools/avatar_impostor_benchmark.tscn")
	)
	container_advanced.add_child(bench_button)


## Scene-authored (settings.tscn's StreakDayDebug row, not built here) — only the production
## gate and the four button handlers live in code. Advances/rewinds/resets/credits the 7-day login
## streak on demand (issue #3018), for exercising each day's modal/widget state without waiting
## for a real jump-in. Not session-scoped — it writes through the same save path a real credit does
## (see StreakManager.debug_advance_day).
func _setup_streak_debug_button() -> void:
	if not Global.feature_flags.dev_tools_enabled():
		%StreakDayDebug.hide()


func _on_button_streak_advance_day_pressed() -> void:
	Global.streak_manager.debug_advance_day()
	print("[StreakDebug] advanced to day %d" % Global.streak_manager.get_progress_day())


func _on_button_streak_rewind_day_pressed() -> void:
	Global.streak_manager.debug_rewind_day()
	print("[StreakDebug] rewound to day %d" % Global.streak_manager.get_progress_day())


func _on_button_streak_reset_pressed() -> void:
	Global.streak_manager.debug_reset_streak()
	print("[StreakDebug] reset to day %d" % Global.streak_manager.get_progress_day())


func _on_button_streak_jump_in_pressed() -> void:
	Global.streak_manager.debug_simulate_jump_in()
	print(
		(
			"[StreakDebug] simulated jump-in, progress day %d"
			% Global.streak_manager.get_progress_day()
		)
	)


func _setup_light_debug_controls() -> void:
	# Scene-authored dynamic light controls (Dev Tools only). Rows are cloned
	# from an existing settings row so they match the style; no .tscn edits.
	if not Global.feature_flags.dev_tools_enabled():
		return
	var template_row := (
		container_advanced.find_child("SceneLogsEnabled", true, false) as HBoxContainer
	)
	if template_row == null:
		return

	var light_settings: Dictionary = DclLightSourceComponent.get_light_settings()

	_add_light_toggle_row(template_row, "Scene Lights", "lights_enabled", light_settings)
	_add_light_toggle_row(template_row, "Light Shadows", "shadows_enabled", light_settings)
	_add_light_toggle_row(template_row, "Light Debug Gizmos", "debug_enabled", light_settings)
	_add_light_toggle_row(
		template_row, "Auto Activation Range", "auto_activation_range", light_settings
	)
	_add_light_toggle_row(
		template_row, "Global Light Budget", "use_global_light_budget", light_settings
	)
	_add_max_lights_row(template_row, int(light_settings["max_lights"]))


func _add_light_toggle_row(
	template_row: HBoxContainer, title: String, setting_key: String, light_settings: Dictionary
) -> void:
	# duplicate(0): skip copying the template's signal connections.
	var row := template_row.duplicate(0) as HBoxContainer
	row.name = "Light_" + setting_key
	var label := row.find_child("Label_Title", false, false) as Label
	label.text = title
	var check := row.find_child("CheckButton*", true, false) as CheckButton
	check.name = "CheckButton_Light_" + setting_key
	check.set_pressed_no_signal(bool(light_settings[setting_key]))
	check.toggled.connect(func(_pressed: bool) -> void: _apply_light_settings_from_ui())
	template_row.get_parent().add_child(row)
	_light_debug_checks[setting_key] = check


func _add_max_lights_row(template_row: HBoxContainer, initial_value: int) -> void:
	var row := template_row.duplicate(0) as HBoxContainer
	row.name = "Light_MaxActiveLights"
	var label := row.find_child("Label_Title", false, false) as Label
	label.text = tr("SETTINGS_MAX_ACTIVE_LIGHTS")
	var check := row.find_child("CheckButton*", true, false) as CheckButton
	check.hide()

	_light_max_lights_spin = SpinBox.new()
	_light_max_lights_spin.min_value = 0
	_light_max_lights_spin.max_value = 64
	_light_max_lights_spin.step = 1
	_light_max_lights_spin.value = initial_value
	_light_max_lights_spin.value_changed.connect(
		func(_value: float) -> void: _apply_light_settings_from_ui()
	)
	row.add_child(_light_max_lights_spin)
	template_row.get_parent().add_child(row)


func _apply_light_settings_from_ui() -> void:
	if Global.get_config().graphic_profile != ConfigData.PROFILE_CUSTOM:
		return
	DclLightSourceComponent.apply_light_settings(
		_light_debug_checks["lights_enabled"].button_pressed,
		_light_debug_checks["shadows_enabled"].button_pressed,
		int(_light_max_lights_spin.value),
		_light_debug_checks["debug_enabled"].button_pressed,
		_light_debug_checks["auto_activation_range"].button_pressed,
		_light_debug_checks["use_global_light_budget"].button_pressed
	)


func _setup_fast_day_cycle_toggle() -> void:
	# Fast day/night cycle (10s per full day) to verify skybox lighting
	# transitions without waiting (issue #2516). Developer tab only, added at
	# the top cloning an existing row so it matches the settings style.
	if not Global.feature_flags.dev_tools_enabled():
		return
	var template_row := (
		container_advanced.find_child("SceneLogsEnabled", true, false) as HBoxContainer
	)
	if template_row == null:
		return
	# duplicate(0): skip copying the template's signal connections.
	var row := template_row.duplicate(0) as HBoxContainer
	row.name = "FastDayCycle"
	var label := row.find_child("Label_Title", false, false) as Label
	label.text = tr("SETTINGS_FAST_DAY_NIGHT_CYCLE_10S")
	var check := row.find_child("CheckButton*", true, false) as CheckButton
	check.name = "CheckButton_FastDayCycle"
	check.button_pressed = false
	check.toggled.connect(
		func(pressed: bool) -> void: Global.skybox_time.debug_time_rotation = pressed
	)
	var rows_container := template_row.get_parent()
	rows_container.add_child(row)
	rows_container.move_child(row, 0)


func _sync_light_controls_for_profile() -> void:
	if _light_debug_checks.is_empty() and _light_max_lights_spin == null:
		return

	var is_custom: bool = Global.get_config().graphic_profile == ConfigData.PROFILE_CUSTOM
	if is_custom:
		for check in _light_debug_checks.values():
			if is_instance_valid(check):
				check.disabled = false
		if is_instance_valid(_light_max_lights_spin):
			_light_max_lights_spin.editable = true
		_apply_light_settings_from_ui()
	else:
		var light_settings := DclLightSourceComponent.get_light_settings()
		for key in _light_debug_checks:
			var check: CheckButton = _light_debug_checks[key]
			if is_instance_valid(check):
				check.disabled = true
				check.set_pressed_no_signal(bool(light_settings.get(key, false)))
		if is_instance_valid(_light_max_lights_spin):
			_light_max_lights_spin.editable = false
			_light_max_lights_spin.set_value_no_signal(int(light_settings.get("max_lights", 0)))


func _sync_custom_profile_controls() -> void:
	if _custom_view_distance_row == null:
		return

	var is_custom: bool = Global.get_config().graphic_profile == ConfigData.PROFILE_CUSTOM
	_custom_view_distance_row.visible = is_custom
	_custom_particles_row.visible = is_custom
	_custom_max_lights_row.visible = is_custom

	if not is_custom:
		return

	var view_distance: float = Global.get_config().view_distance
	_custom_view_distance_slider.set_value_no_signal(view_distance)
	_sync_custom_view_distance_label(view_distance)
	_custom_particles_dropdown.select(Global.get_config().particle_quality)
	_custom_max_lights_spin.set_value_no_signal(
		int(DclLightSourceComponent.get_light_settings().get("max_lights", 0))
	)


func _sync_custom_view_distance_label(value: float) -> void:
	if is_instance_valid(_custom_view_distance_value_label):
		_custom_view_distance_value_label.text = "%dm" % int(value)


func _setup_custom_profile_controls() -> void:
	# Three per-setting rows that only appear for the Custom profile. Custom is not offered
	# in production (see _populate_graphic_profile_items), so its rows are not built either.
	if Global.is_production():
		return
	var template_row := (
		container_advanced.find_child("SceneLogsEnabled", true, false) as HBoxContainer
	)
	if template_row == null:
		return
	var rows_container := dropdown_list_graphic_profiles.get_parent()
	if rows_container == null:
		return

	var profile_idx := dropdown_list_graphic_profiles.get_index()

	# View Distance
	_custom_view_distance_row = _make_custom_profile_row(
		template_row, "CustomViewDistance", tr("SETTINGS_VIEW_DISTANCE")
	)
	_custom_view_distance_slider = HSlider.new()
	_custom_view_distance_slider.min_value = 20
	_custom_view_distance_slider.max_value = 320
	_custom_view_distance_slider.step = 10
	_custom_view_distance_slider.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_custom_view_distance_slider.value_changed.connect(_on_custom_view_distance_changed)

	_custom_view_distance_value_label = Label.new()
	_custom_view_distance_value_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT

	var view_controls := HBoxContainer.new()
	view_controls.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	view_controls.add_child(_custom_view_distance_slider)
	view_controls.add_child(_custom_view_distance_value_label)
	_custom_view_distance_row.add_child(view_controls)
	rows_container.add_child(_custom_view_distance_row)
	rows_container.move_child(_custom_view_distance_row, profile_idx + 1)

	# Particles
	_custom_particles_row = _make_custom_profile_row(
		template_row, "CustomParticles", tr("SETTINGS_PARTICLES")
	)
	# The SCENE, not DropdownList.new(): the script's @onready vars resolve %-unique
	# nodes that live in dropdown_list.tscn, so a bare script instance leaves every
	# one of them null. That logs "Node not found" and then segfaults the renderer
	# on release builds, which debug tolerates (crash on opening Settings, #2672).
	_custom_particles_dropdown = _DROPDOWN_LIST_SCENE.instantiate()
	_populate_custom_particles_items()
	_custom_particles_dropdown.item_selected.connect(_on_custom_particles_changed)
	_custom_particles_row.add_child(_custom_particles_dropdown)
	rows_container.add_child(_custom_particles_row)
	rows_container.move_child(_custom_particles_row, profile_idx + 2)

	# Max Active Lights
	_custom_max_lights_row = _make_custom_profile_row(
		template_row, "CustomMaxLights", tr("SETTINGS_MAX_ACTIVE_LIGHTS")
	)
	_custom_max_lights_spin = SpinBox.new()
	_custom_max_lights_spin.min_value = 0
	_custom_max_lights_spin.max_value = 64
	_custom_max_lights_spin.step = 1
	_custom_max_lights_spin.value_changed.connect(_on_custom_max_lights_changed)
	_custom_max_lights_row.add_child(_custom_max_lights_spin)
	rows_container.add_child(_custom_max_lights_row)
	rows_container.move_child(_custom_max_lights_row, profile_idx + 3)

	_sync_custom_profile_controls()


func _make_custom_profile_row(
	template_row: HBoxContainer, name: String, title: String
) -> HBoxContainer:
	var row := template_row.duplicate(0) as HBoxContainer
	row.name = name
	row.visible = false
	var label := row.find_child("Label_Title", false, false) as Label
	label.text = title
	var check := row.find_child("CheckButton*", true, false) as CheckButton
	if check != null:
		check.queue_free()
	return row


func _on_custom_view_distance_changed(value: float) -> void:
	Global.get_config().view_distance = value
	if is_instance_valid(Global.player_camera_node):
		Global.player_camera_node.far = value
	Global.get_config().save_to_settings_file()
	_sync_custom_view_distance_label(value)


func _on_custom_particles_changed(index: int) -> void:
	Global.get_config().particle_quality = index
	AvatarAnimHelpers.apply_particles_enabled(index > 0)
	GraphicSettings.apply_particle_quality(index)
	Global.get_config().save_to_settings_file()


func _on_custom_max_lights_changed(value: float) -> void:
	var light_settings := DclLightSourceComponent.get_light_settings()
	DclLightSourceComponent.apply_light_settings(
		light_settings["lights_enabled"],
		light_settings["shadows_enabled"],
		int(value),
		light_settings["debug_enabled"],
		light_settings["auto_activation_range"],
		light_settings["use_global_light_budget"]
	)
	Global.get_config().save_to_settings_file()


func _setup_dynamic_graphics() -> void:
	# Only show on mobile platforms
	dynamic_graphics_container.visible = Global.is_mobile()

	if not Global.is_mobile():
		return

	# Initialize checkbox state
	var is_enabled: bool = Global.get_config().dynamic_graphics_enabled
	check_button_dynamic_graphics.set_pressed_no_signal(is_enabled)
	dropdown_list_graphic_profiles.disabled = is_enabled
	# Update UI state
	_update_dynamic_graphics_status()

	# Connect to manager signal to update UI when profile changes dynamically
	Global.dynamic_graphics_manager.profile_change_requested.connect(
		func(_profile: int):
			refresh_graphic_settings()
			_update_dynamic_graphics_status()
	)


func _on_check_button_dynamic_graphics_toggled(toggled_on: bool) -> void:
	dropdown_list_graphic_profiles.disabled = toggled_on
	Global.get_config().dynamic_graphics_enabled = toggled_on
	Global.get_config().save_to_settings_file()

	# Enable/disable the dynamic graphics manager
	Global.dynamic_graphics_manager.set_enabled(toggled_on)

	# Update UI state
	_update_dynamic_graphics_status()


func _update_dynamic_graphics_status() -> void:
	if not Global.is_mobile():
		return

	var manager = Global.dynamic_graphics_manager
	if manager == null or not manager.is_enabled():
		#label_dynamic_graphics_status.text = ""
		return

	var current_profile: int = manager.get_current_profile()
	dropdown_list_graphic_profiles.select(current_profile)
	var state_name: String = manager.get_state_name()
	var profile_name: String = GraphicSettings.PROFILE_NAMES[current_profile]

	match state_name:
		"Disabled":
			print("")
		"WarmingUp":
			var remaining := int(manager.get_warmup_remaining())
			print("Warming up... (%ds)" % remaining)
		"Monitoring":
			print("Active - Current: %s" % profile_name)
		"Cooldown":
			var remaining := int(manager.get_cooldown_remaining())
			print("Cooldown (%ds) - Current: %s" % [remaining, profile_name])


func _on_dropdown_list_graphic_profiles_item_selected(index: int) -> void:
	# Use centralized profile application (handles all parameters)
	# 0: Very Low, 1: Low, 2: Medium, 3: High, 4: Custom
	if index < ConfigData.PROFILE_CUSTOM:
		GraphicSettings.apply_graphic_profile(index)
	else:
		Global.get_config().graphic_profile = index  # Custom - keep current settings

	refresh_graphic_settings()
	Global.get_config().save_to_settings_file()

	# Notify dynamic graphics manager of manual profile change
	Global.dynamic_graphics_manager.on_manual_profile_change(index)


func _on_dropdown_list_custom_skybox_item_selected(index: int) -> void:
	var time: int = GraphicSettings.SKYBOX_TIME_NAMES[index].secs
	if Global.get_config().skybox_time != time:
		Global.get_config().skybox_time = time


func _on_button_privacy_policy_pressed() -> void:
	const PRIVACY_POLICY_URL = "https://decentraland.org/privacy/"
	Global.open_url(PRIVACY_POLICY_URL)


func _on_button_content_policy_pressed() -> void:
	const CONTENT_POLICY_URL = "https://decentraland.org/content/"
	Global.open_url(CONTENT_POLICY_URL)


func _on_button_terms_of_service_pressed() -> void:
	const TERMS_OF_USE_URL = "https://decentraland.org/terms/"
	Global.open_url(TERMS_OF_USE_URL)


func _on_button_discord_pressed() -> void:
	const DISCORD_URL = "https://discord.com/channels/417796904760639509/1446513533893218465"
	Global.open_url(DISCORD_URL)


func show_panel() -> void:
	show()


func hide_panel() -> void:
	hide()
	panel_closed.emit()


func _on_visibility_changed() -> void:
	if is_node_ready() and is_inside_tree() and is_visible_in_tree():
		# Reset to the section list (portrait) / first section, but keep the current device
		# orientation: opened from the navbar in landscape it stays landscape; opened as the
		# pre-explorer menu in portrait it stays portrait.
		_portrait_detail = false
		_select_section(_default_section_key(), false)
		scroll_sections.scroll_vertical = 0
		_refresh_hide_explorer_ui_row()


func _on_check_button_scene_processing_paused_toggled(toggled_on: bool) -> void:
	emit_signal("request_pause_scenes", toggled_on)


func _on_check_button_multiplayer_debug_toggled(toggled_on: bool) -> void:
	request_multiplayer_debug.emit(toggled_on)


func _on_check_button_raycast_debugger_toggled(toggled_on: bool) -> void:
	Global.set_raycast_debugger_enable(toggled_on)


func _on_check_button_show_interactable_area_toggled(toggled_on: bool) -> void:
	var explorer = Global.get_explorer()
	if is_instance_valid(explorer):
		explorer.set_interactable_area_visible(toggled_on)


func _on_check_button_scene_logs_enabled_toggled(toggled_on: bool) -> void:
	request_debug_panel.emit(toggled_on)


func _on_dropdown_list_realm_item_selected(index: int) -> void:
	var realm_text := dropdown_list_realm.get_item_text(index)
	var explorer = Global.get_explorer()
	if is_instance_valid(explorer):
		Global.close_menu.emit()
		Global.set_orientation_landscape()
		Navigator.async_go(Destination.from_input(realm_text), "on_changerealm")
	else:
		Global.close_menu.emit()
		Global.get_config().last_realm_joined = realm_text
		Global.get_config().last_parcel_position = Vector2i.ZERO
		get_tree().change_scene_to_file("res://src/ui/explorer.tscn")


func _on_avatar_and_emotes_volume_value_changed(value: float) -> void:
	Global.get_config().audio_avatar_and_emotes_volume = value
	AudioSettings.apply_avatar_and_emotes_volume_settings()
	Global.get_config().save_to_settings_file()


func _on_custom_button_sign_out_pressed() -> void:
	Global.sign_out()


## Account section header (name / tag / address) + the landscape avatar preview. Populated from the
## live profile and kept in sync on profile changes. The GuestUpgradeCard manages its own guest-only
## visibility. (Email display for signed-in users is deferred — no stored-email source yet.)
func _setup_account_section() -> void:
	if not Global.player_identity.profile_changed.is_connected(_on_account_profile_changed):
		Global.player_identity.profile_changed.connect(_on_account_profile_changed)
	# The avatar preview is a sibling of the settings root (not inside the content ScrollContainer),
	# so it escapes the scroll's clip and can grow tall (overlapping the header) while still drawing
	# below the delete-confirmation popup and toasts (which live outside this scene). Its rect tracks
	# the empty placeholder column via _position_account_avatar; the scene's own anchors are ignored.
	avatar_preview_account.snap_top_to_viewport = false
	# Hidden until Account is selected in landscape; _update_avatar_background drives it from there.
	avatar_preview_account.visible = false
	# preview_margin_top is set dynamically from the header's real height in _position_account_avatar.
	avatar_preview_account.preview_margin_bottom = _ACCOUNT_AVATAR_FEET_INSET
	if not avatar_column.item_rect_changed.is_connected(_position_account_avatar):
		avatar_column.item_rect_changed.connect(_position_account_avatar)
	if not avatar_preview_account.visibility_changed.is_connected(_position_account_avatar):
		avatar_preview_account.visibility_changed.connect(_position_account_avatar)
	_refresh_account_header()
	_async_refresh_account_avatar()
	_position_account_avatar.call_deferred()


## The avatar preview (and the full-screen backdrop behind it) is landscape-only and lives only in
## the Account section. Since the preview is now a settings-root sibling (not a child of the
## placeholder column), it no longer inherits the column's portrait-hide — so drive it here too.
func _update_avatar_background() -> void:
	var show_avatar: bool = (
		_current_section_key == "account" and not Global.is_orientation_portrait()
	)
	if is_instance_valid(texture_avatar_background):
		texture_avatar_background.visible = show_avatar
	if is_instance_valid(avatar_preview_account):
		avatar_preview_account.visible = show_avatar


## Places the avatar over its placeholder column, stretched from the screen top (so it can overlap
## the header — preview_margin_top keeps the head below it) down to the column's bottom.
func _position_account_avatar() -> void:
	if not is_instance_valid(avatar_preview_account) or not is_instance_valid(avatar_column):
		return
	var col: Control = avatar_column
	if not avatar_preview_account.is_visible_in_tree():
		return
	# Bottom of the preview aligns with the Version label's bottom (same margin as the feet); fall
	# back to the column's own bottom if the label isn't ready.
	var bottom: float = col.global_position.y + col.size.y
	if is_instance_valid(label_version):
		bottom = label_version.global_position.y + label_version.size.y
	avatar_preview_account.global_position = Vector2(col.global_position.x, 0.0)
	avatar_preview_account.size = Vector2(col.size.x, maxf(0.0, bottom))
	# Head overlaps slightly into the header: the rect starts at screen top (y=0), so the top inset is
	# the header column's real bottom (its height + top safe-area margin) minus the overlap.
	if is_instance_valid(header_column):
		var header_bottom: float = header_column.global_position.y + header_column.size.y
		avatar_preview_account.preview_margin_top = roundi(
			header_bottom - _ACCOUNT_AVATAR_HEAD_OVERLAP
		)


func _on_account_profile_changed(_new_profile: DclUserProfile) -> void:
	_refresh_account_header()
	_async_refresh_account_avatar()


func _refresh_account_header() -> void:
	var profile: DclUserProfile = Global.player_identity.get_profile_or_null()
	if profile == null:
		return
	var address: String = profile.get_ethereum_address()
	label_account_address.text = Global.shorten_address(address)
	# Keep the nickname colour from the scene (no per-player tint).
	label_account_nickname.text = profile.get_name()
	# Claimed names carry no #tag (they show a badge on the passport); otherwise the tag is the last
	# four hex of the address, mirroring the profile passport.
	if profile.has_claimed_name() or address.length() < 4:
		label_account_tag.text = ""
		label_account_tag.hide()
	else:
		label_account_tag.show()
		label_account_tag.text = "#" + address.substr(address.length() - 4, 4)


## The 3D preview only renders in landscape (its container hides in portrait), so skip the avatar
## load in portrait; it's refreshed on the next profile change or when reopening in landscape.
func _async_refresh_account_avatar() -> void:
	# The preview is Account-only and landscape-only, so don't load it otherwise (e.g. every rotation).
	if Global.is_orientation_portrait() or _current_section_key != "account":
		return
	var profile: DclUserProfile = Global.player_identity.get_profile_or_null()
	if profile == null:
		return
	# One load at a time; if a newer request (profile_changed / re-entry) arrives mid-load, don't
	# drop it — remember it and run once more when the current load finishes, so the avatar isn't stale.
	if _avatar_refresh_in_flight:
		_avatar_refresh_pending = true
		return
	_avatar_refresh_in_flight = true
	await avatar_preview_account.avatar.async_update_avatar_from_profile(profile)
	_avatar_refresh_in_flight = false
	if _avatar_refresh_pending:
		_avatar_refresh_pending = false
		_async_refresh_account_avatar()


func _on_button_return_to_discover_pressed() -> void:
	# Dev Tools: leave the current world and return to the Discover menu while
	# staying signed in (soft sign-out). See Global.return_to_discover().
	Global.return_to_discover()


## Dropdown items are plain strings once added, so unlike a scene `text` property they do not
## re-translate themselves on NOTIFICATION_TRANSLATION_CHANGED. Only the dropdowns whose items are
## translated are rebuilt; realm URLs are data and stay as they are.
func _populate_camera_mode_items() -> void:
	var previous := dropdown_list_camera_mode.selected
	dropdown_list_camera_mode.clear()
	dropdown_list_camera_mode.add_item(
		tr("SETTINGS_CAMERA_FIRST_PERSON"), Global.CameraMode.FIRST_PERSON
	)
	dropdown_list_camera_mode.add_item(
		tr("SETTINGS_CAMERA_THIRD_PERSON"), Global.CameraMode.THIRD_PERSON
	)
	if previous >= 0:
		dropdown_list_camera_mode.select(previous)


func _populate_graphic_profile_items() -> void:
	# DropdownList items are finished text, not keys: both display nodes are
	# auto_translate_mode = 2 (dropdown_list.tscn, dropdown_item.tscn).
	# Custom is dev-only (no designed UI yet): it is the last entry, so leaving it out in
	# production keeps the other indices aligned with ConfigData's profile ids. It's what
	# makes the Custom-only controls below reachable.
	var previous := dropdown_list_graphic_profiles.selected
	dropdown_list_graphic_profiles.clear()
	for index in GraphicSettings.PROFILE_KEYS.size():
		if index == ConfigData.PROFILE_CUSTOM and Global.is_production():
			continue
		dropdown_list_graphic_profiles.add_item(tr(GraphicSettings.PROFILE_KEYS[index]))
	if previous >= 0:
		dropdown_list_graphic_profiles.select(previous)


func _populate_skybox_items() -> void:
	var previous := dropdown_list_custom_skybox.selected
	dropdown_list_custom_skybox.clear()
	for index in GraphicSettings.SKYBOX_TIME_NAMES.size():
		dropdown_list_custom_skybox.add_item(
			tr(GraphicSettings.SKYBOX_TIME_NAMES[index].key), index
		)
	if previous >= 0:
		dropdown_list_custom_skybox.select(previous)


func _populate_cache_size_items() -> void:
	var previous := dropdown_list_max_cache_size.selected
	dropdown_list_max_cache_size.clear()
	# The id is the index, because that is what _on_dropdown_list_max_cache_size_item_selected()
	# stores in max_cache_size and what indexes CACHE_SIZE_MB. Sizes are derived from
	# CACHE_SIZE_MB rather than a second literal list, so the two cannot drift apart.
	for i in CACHE_SIZE_MB.size():
		dropdown_list_max_cache_size.add_item(
			TranslationKey.new("SETTINGS_CACHE_SIZE_GB").format({"size": CACHE_SIZE_MB[i] / 1024}),
			i
		)
	if previous >= 0:
		dropdown_list_max_cache_size.select(previous)


func _notification(what: int) -> void:
	if what == NOTIFICATION_TRANSLATION_CHANGED and is_node_ready():
		_populate_camera_mode_items()
		_populate_cache_size_items()
		_populate_graphic_profile_items()
		_populate_skybox_items()
		_populate_language_dropdown_items()
		_update_current_cache_size()
		_retranslate_custom_profile_rows()
		_retranslate_section_list()


## Section rows, the header title and the version label are built with tr()-resolved strings, so
## they need manual re-translation on locale change (same convention as the dropdowns above).
func _retranslate_section_list() -> void:
	for row in _rows_by_key.values():
		if is_instance_valid(row):
			row.retranslate()
	_update_header()
	_refresh_version_label()


## Production shows the clean marketing version, prefixed with "Version" (e.g. "Version 1.13.0").
## Staging/dev show the full diagnostic string (build number + commit hash + environment), with no
## prefix and 2pt smaller so the longer text fits.
func _refresh_version_label() -> void:
	if Global.is_production():
		label_version.label_settings.font_size = _VERSION_FONT_SIZE
		label_version.text = TranslationKey.new("SETTINGS_VERSION").format(
			{"version": _display_version()}
		)
	else:
		label_version.label_settings.font_size = _VERSION_FONT_SIZE - 2
		label_version.text = _display_version()


func _display_version() -> String:
	if Global.is_production():
		return _marketing_version()
	return DclGlobal.get_full_version()


## User-facing marketing version: just major.minor.patch, no build number/hash/env. `get_short_version`
## keeps the build segment (e.g. "1.13.0.1234"), so drop everything after the third dot component.
func _marketing_version() -> String:
	var parts: PackedStringArray = DclGlobal.get_short_version().split(".")
	if parts.size() >= 3:
		return "%s.%s.%s" % [parts[0], parts[1], parts[2]]
	return DclGlobal.get_short_version()


func _on_version_copy_pressed() -> void:
	DisplayServer.clipboard_set(_display_version())
	Global.send_haptic_feedback()
	NotificationsManager.show_system_toast(tr("TOAST_COPIED"), tr("TOAST_VERSION_COPIED"))


func _populate_custom_particles_items() -> void:
	if _custom_particles_dropdown == null:
		return
	var previous := _custom_particles_dropdown.selected
	_custom_particles_dropdown.clear()
	_custom_particles_dropdown.add_item(tr("SETTINGS_PARTICLES_OFF"), 0)
	_custom_particles_dropdown.add_item(tr("SETTINGS_GRAPHIC_PROFILE_LOW"), 1)
	_custom_particles_dropdown.add_item(tr("SETTINGS_GRAPHIC_PROFILE_MEDIUM"), 2)
	_custom_particles_dropdown.add_item(tr("SETTINGS_GRAPHIC_PROFILE_HIGH"), 3)
	if previous >= 0:
		_custom_particles_dropdown.select(previous)


## The Custom rows are built at runtime with tr()-resolved strings, so they need
## manual re-translation on locale change (same convention as the dropdowns above).
func _retranslate_custom_profile_rows() -> void:
	if _custom_view_distance_row == null:
		return
	(_custom_view_distance_row.find_child("Label_Title", false, false) as Label).text = tr(
		"SETTINGS_VIEW_DISTANCE"
	)
	(_custom_particles_row.find_child("Label_Title", false, false) as Label).text = tr(
		"SETTINGS_PARTICLES"
	)
	(_custom_max_lights_row.find_child("Label_Title", false, false) as Label).text = tr(
		"SETTINGS_MAX_ACTIVE_LIGHTS"
	)
	_populate_custom_particles_items()


func _populate_language_dropdown_items() -> void:
	if LocaleSettings.selectable_locales().size() < 2:
		return
	# Re-derive the selection from the saved config rather than restoring the previous index:
	# the two diverge whenever the locale changed by any route other than this dropdown.
	dropdown_list_language.clear()
	_populate_language_dropdown()


func _on_button_help_pressed() -> void:
	var url = "https://decentraland.org/help"
	Global.open_url(url)
