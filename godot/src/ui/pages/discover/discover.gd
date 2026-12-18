class_name Discover
extends Control

# The name play_stream() registers the seasonal track under with MusicPlayer — not a
# res://assets/sfx/ambient/ resource name, just a marker get_current_music() is compared against.
const SEASONAL_MUSIC_NAME := "seasonal_discover"
# places_featured.fetch_tag swaps between these — content ops tags places "season" instead of
# "featured" for the duration, same carousel, no separate flag.
const DEFAULT_FEATURED_TAG := "featured"
const SEASONAL_FEATURED_TAG := "season"

var search_text: String = ""
var _generator_statuses: Dictionary = {}
# Whatever Global.music_player was playing right before the seasonal track took over — restored
# once Discover is hidden, so leaving it doesn't leave the seasonal track running elsewhere.
var _music_before_seasonal: String = ""
# Guards _show_streak_modal_if_pending() against overlapping calls — it's awaited from both
# _ready() and every _on_visibility_changed() re-show, and take_pending_modal()/
# take_current_reminder() being one-shot consuming reads doesn't stop two concurrent calls from
# each resolving a different state and racing to show/suppress-nudge/resume-nudge independently.
var _showing_streak_modal: bool = false
# True from the moment a Discover visit is counted until Discover is hidden again.
var _visit_counted: bool = false

@onready var texture_rect_background: TextureRect = $TextureRect
@onready var vbox_page: VBoxContainer = $TextureRect/VBoxContainer
@onready var texture_rect_seasonal_overlay: TextureRect = %TextureRect_SeasonalOverlay
@onready var jump_in: SidePanelWrapper = %JumpIn
@onready var event_details: SidePanelWrapper = %EventDetails

@onready var search_bar: SearchBar = %SearchBar

@onready var friends_online: VBoxContainer = %FriendsOnline
@onready var last_visited: VBoxContainer = %LastVisited
@onready var game_jam: VBoxContainer = %GameJam
@onready var places_featured: SnapCarousel = %PlacesFeatured
@onready var places_most_active: VBoxContainer = %PlacesMostActive
@onready var new_in_decentraland: VBoxContainer = %NewInDecentraland
@onready var events: VBoxContainer = %Events
@onready var places_favorites: VBoxContainer = %PlacesFavorites
@onready var places_my_places: VBoxContainer = %PlacesMyPlaces
@onready var search_container: SearchSuggestions = %SearchSugestionsContainer
@onready var button_back_to_explorer: Button = %Button_BackToExplorer
@onready var label_title: Label = %Label_Title
@onready var container_content: ScrollRubberContainer = %ScrollContainer_Content
@onready var friend_jump_in: SidePanelWrapper = %FriendJumpIn
@onready var guest_upgrade_card: GuestUpgradeCard = %GuestUpgradeCard
@onready var streak_widget_card: StreakWidgetCard = %StreakWidgetCard
@onready var button_credits: CreditsBalanceButton = %Button_Credits

static var _low_spec_warning_shown: bool = false
# Caps _show_device_support_modal_if_needed() to one real evaluation per process lifetime — the
# persisted schedule (shown_count / first_detected_unix) is what governs re-showing across
# separate app launches; without this latch, every Discover visibility change within the SAME
# session re-runs the due-check against the same wall clock, which can cascade through several
# re-show tiers back-to-back if the device returns after a long gap (#2936 review).
static var _device_support_modal_resolved_this_session: bool = false


func _ready():
	UiSounds.install_audio_recusirve(self)
	button_back_to_explorer.hide()
	jump_in.hide()
	event_details.hide()
	search_bar.close_searchbar()
	Global.seasonal_skin_manager.seasonal_assets_ready.connect(_apply_seasonal_skin)
	Global.seasonal_skin_manager.seasonal_assets_ready.connect(_apply_seasonal_featured_tag)
	resized.connect(_extend_background_to_screen_bottom)
	_extend_background_to_screen_bottom.call_deferred()

	jump_in.jump_in.connect(_on_jump_in_jump_in)
	jump_in.jump_in_world.connect(_on_jump_in_world)
	event_details.jump_in.connect(_on_event_details_jump_in)
	event_details.jump_in_world.connect(_on_event_details_jump_in_world)
	friend_jump_in.jump_in.connect(_on_friend_jump_in)
	friend_jump_in.jump_in_world.connect(_on_friend_jump_in_world)
	friend_jump_in.hide()

	places_featured.card_tapped.connect(_on_featured_card_tapped)

	search_container.hide()
	search_container.keyword_selected.connect(_async_on_keyword_selected)
	search_container.should_show_container.connect(_on_should_show_suggestions_container)
	search_bar.cleared.connect(_on_search_bar_cleared)
	container_content.show()

	if streak_widget_card:
		streak_widget_card.refresh_visibility()
	_show_streak_modal_if_pending()
	if is_visible_in_tree():
		_count_discover_visit()

	friends_online.generator.report_loading_status.connect(
		_on_report_loading_status.bind(friends_online)
	)
	last_visited.generator.report_loading_status.connect(
		_on_report_loading_status.bind(last_visited)
	)
	game_jam.generator.report_loading_status.connect(_on_report_loading_status.bind(game_jam))
	places_most_active.generator.report_loading_status.connect(
		_on_report_loading_status.bind(places_most_active)
	)
	new_in_decentraland.generator.report_loading_status.connect(
		_on_report_loading_status.bind(new_in_decentraland)
	)
	events.generator.report_loading_status.connect(_on_report_loading_status.bind(events))
	places_favorites.generator.report_loading_status.connect(
		_on_report_loading_status.bind(places_favorites)
	)
	# Not in _get_active_carousels(), so it doesn't change the messages; its report only re-sends
	# the DISCOVER snapshot once My Places has loaded.
	places_my_places.generator.report_loading_status.connect(
		_on_report_loading_status.bind(places_my_places)
	)


## Consumes StreakManager's queued modal (set in-world by credit_jump_in(), issue #3018) and
## shows it here — Discover is the only place login-streak modals appear. A fresh credit's own
## celebration always wins; only if there isn't one does a "come finish today's mission" reminder
## (Figma "D2-Streak", for a day the player hasn't jumped into yet) get a chance to show instead.
# gdlint:ignore = async-function-name
func _show_streak_modal_if_pending() -> void:
	if _showing_streak_modal:
		return
	_showing_streak_modal = true
	var pending := Global.streak_manager.take_pending_modal()
	if not pending.is_empty():
		var shown := await _async_show_streak_modal_and_wait(
			StreakModal.state_from_pending(pending), Global.streak_manager.get_progress_day()
		)
		if not shown:
			Global.streak_manager.requeue_pending_modal(pending)
	else:
		await _async_show_streak_current_reminder_if_pending()
	_showing_streak_modal = false


# gdlint:ignore = async-function-name
func _async_show_streak_current_reminder_if_pending() -> void:
	var pending_day := Global.streak_manager.take_current_reminder()
	if pending_day == 0:
		return
	var shown := await _async_show_streak_modal_and_wait(
		Global.streak_manager.compute_modal_state(pending_day),
		Global.streak_manager.get_effective_progress_day(),
		pending_day
	)
	if not shown:
		Global.streak_manager.untake_current_reminder(pending_day)


func _async_show_streak_modal_and_wait(
	state: int, progress_day: int, pending_day: int = -1
) -> bool:
	var is_guest := StreakManager.is_unlinked_guest()
	Global.upgrade_nudge_coordinator.suppress_until_cleared("streak", self)
	var shown := await Global.streak_modal_controller.async_show_streak_modal(
		state, progress_day, is_guest, self, pending_day
	)
	if shown and is_instance_valid(Global.streak_modal_controller.current_streak_modal):
		await Global.streak_modal_controller.current_streak_modal.tree_exited
		# A loading screen can start only after the modal was already fully shown — the
		# controller force-closes it in that case, but by then this function had already
		# captured `shown = true`. Treat that close the same as never having shown it (#2867).
		if Global.streak_modal_controller.last_show_interrupted_by_loading:
			shown = false
	if streak_widget_card:
		streak_widget_card.refresh_visibility()
	Global.upgrade_nudge_coordinator.resume("streak", self)
	return shown


func _on_featured_card_tapped(index: int) -> void:
	var cards = places_featured.get_cards()
	if index >= 0 and index < cards.size():
		var card = cards[index]
		var data = card.get_place_data().duplicate()
		var tex = card.get_texture()
		if tex:
			data["_preloaded_texture"] = tex
		data["_carousel"] = "featured"
		data["_carousel_position"] = index
		jump_in.set_data(data)
		jump_in.open_panel.call_deferred()


func on_item_pressed(data, card: PlaceItem = null):
	if card:
		_set_card_origin(data, card)
	jump_in.set_data(data)
	jump_in.open_panel()


func on_friend_pressed(data, card: PlaceItem = null):
	if card:
		_set_card_origin(data, card)
	friend_jump_in.set_data(data)
	friend_jump_in.open_panel()


# Carousel node -> key, shared by the DISCOVER event's `carousels` and the `carousel` that
# PLACE_DETAILS / PLACE_DETAIL_CLICK log, so the two always join. `featured` is a SnapCarousel
# and is handled on its own.
func _carousel_keys() -> Dictionary:
	# search_param, not search_text: search_text follows keystrokes before a search is submitted.
	var searching: bool = not places_most_active.generator.search_param.is_empty()
	return {
		friends_online: "friends",
		last_visited: "last_visited",
		game_jam: "game_jam",
		places_most_active: "search" if searching else "most_active",
		new_in_decentraland: "new_in_decentraland",
		events: "events",
		places_favorites: "favorites",
		places_my_places: "my_places",
	}


# 0-based slots count PlaceItem siblings, the same way _collect_carousel_data() does.
func _set_card_origin(data: Dictionary, card: PlaceItem) -> void:
	var container := card.get_parent()
	var carousel_keys := _carousel_keys()
	# Both keys or neither: a slot without its carousel would read as a real position.
	for carousel in carousel_keys:
		if carousel.item_container == container:
			data["_carousel"] = carousel_keys[carousel]
			var slot := 0
			for child in container.get_children():
				if child == card:
					break
				if child is PlaceItem:
					slot += 1
			data["_carousel_position"] = slot
			return
	push_warning("[Discover] place card tapped from an untracked carousel")


func _on_friend_jump_in(parcel_position: Vector2i, realm: String):
	friend_jump_in.hide()
	Global.async_teleport_to(parcel_position, realm)


func _on_friend_jump_in_world(realm: String):
	friend_jump_in.hide()
	Global.async_join_world(realm)


func on_event_pressed(data):
	if data is String:
		_async_handle_event_notification(data)
		return
	event_details.set_data(data)
	event_details.open_panel()


func async_open_event_by_id(event_id: String) -> void:
	_async_handle_event_notification(event_id)


func async_open_place_by_id(place_id: String) -> void:
	var response = await PlacesHelper.async_get_place_by_id(place_id)
	if response is PromiseError:
		printerr("[Discover] Failed to fetch place data: ", response.get_error())
		return
	var json: Dictionary = response.get_string_response_as_json()
	var place_data: Dictionary = json.get("data", json)
	if place_data.is_empty():
		printerr("[Discover] Empty place data for id: ", place_id)
		return
	place_data["_carousel"] = "deeplink"
	on_item_pressed(place_data)


func _on_jump_in_jump_in(parcel_position: Vector2i, realm: String):
	jump_in.hide()
	Global.async_teleport_to(parcel_position, realm)


func _on_jump_in_world(realm: String):
	jump_in.hide()
	Global.async_join_world(realm)


# Shared with menu.gd so every DISCOVER event carries the same `location`.
static func get_ui_location() -> String:
	return "in_game" if Global.get_explorer() else "pre_game"


func _on_visibility_changed():
	if is_node_ready() and is_inside_tree() and is_visible_in_tree():
		last_visited.generator.async_request_last_places(0, 10)
		friends_online.generator.on_request(0, 10)
		# Discover lives for one whole menu session (menu.gd's _free_screens doc) — switching
		# tabs away and back just shows()/hides() this same instance, _ready() never runs again.
		# Re-check both on every re-show, not just the first, or a streak credited while on
		# another tab (e.g. the Settings "Advance Streak Day" dev button) never surfaces its
		# modal/widget update.
		if streak_widget_card:
			streak_widget_card.refresh_visibility()
		_show_streak_modal_if_pending()
		_count_discover_visit()
		# Must run before set_orientation_portrait() below: if a device-support modal is due, it
		# suppresses UpgradeNudgeCoordinator synchronously so the orientation-change signal that
		# call fires can't open the guest-upgrade modal first (#2936 / #2935 outrank it).
		_show_device_support_modal_if_needed()
		Global.set_orientation_portrait()
		Global.metrics.track_screen_viewed(
			"DISCOVER", JSON.stringify({"location": get_ui_location()})
		)
		_show_low_spec_warning_if_needed()
		if Global.get_explorer():
			if button_back_to_explorer:
				button_back_to_explorer.show()
		# Before the seasonal swap, which keeps the lobby track as the one to restore.
		Global.music_player.enter_discover()
		# Fire-and-forget, no-op after the first call — see async_request_assets().
		Global.seasonal_skin_manager.async_request_assets()
		_apply_seasonal_skin()
		_apply_seasonal_featured_tag()
	else:
		_visit_counted = false
		# Only restore if the seasonal track is still playing (don't fight a later change), and
		# stop() rather than play("") when nothing played before — the latter just no-ops.
		if Global.music_player.get_current_music() == SEASONAL_MUSIC_NAME:
			if _music_before_seasonal.is_empty():
				Global.music_player.stop()
			else:
				Global.music_player.play(_music_before_seasonal)
			_music_before_seasonal = ""
		Global.music_player.exit_discover()


# Each guest account's first Discover visit keeps the upgrade card hidden; later visits let it show.
# Called from _ready() too, because the standalone menu adds Discover visible and no visibility
# change fires.
func _count_discover_visit() -> void:
	if _visit_counted:
		return
	_visit_counted = true
	var config: ConfigData = Global.get_config()
	var guest_address: String = ""
	if Global.player_identity != null and Global.player_identity.is_thirdweb_guest():
		guest_address = String(Global.player_identity.get_address_str())
	var first_visit: bool = (
		not guest_address.is_empty() and config.guest_first_discover_visit_address != guest_address
	)
	if first_visit:
		config.guest_first_discover_visit_address = guest_address
		config.save_to_settings_file()
	if guest_upgrade_card and guest_upgrade_card.held_hidden != first_visit:
		guest_upgrade_card.held_hidden = first_visit
		guest_upgrade_card.refresh_visibility()


# Shown on arrival (the standalone menu adds it visible, so no visibility change fires) and gone
# with the tree (a jump-in or a return to Discover frees it while showing).
func _enter_tree() -> void:
	if is_visible_in_tree() and is_instance_valid(Global.music_player):
		Global.music_player.enter_discover()


func _exit_tree() -> void:
	if is_instance_valid(Global.music_player):
		Global.music_player.exit_discover()


## The background and the seasonal overlay reach the screen's bottom edge, behind the navbar, so
## the overlay is fitted to the screen's shape and not to how tall the page is.
func _extend_background_to_screen_bottom() -> void:
	var below_page: float = maxf(get_viewport_rect().size.y - get_global_rect().end.y, 0.0)
	texture_rect_background.offset_bottom = below_page
	vbox_page.offset_bottom = -below_page


## Shows/hides the seasonal overlay and swaps Discover's music, per SeasonalSkinManager
## (issue #3025). Starting the music is gated on is_visible_in_tree(): the fetch it reacts to
## can resolve after the player already left Discover, and the overlay texture is harmless to
## set either way (a hidden Control never draws it), but starting a track isn't.
func _apply_seasonal_skin() -> void:
	if not is_instance_valid(texture_rect_seasonal_overlay):
		return
	if not Global.seasonal_skin_manager.is_seasonal_skin_active():
		texture_rect_seasonal_overlay.visible = false
		return
	var overlay_texture := Global.seasonal_skin_manager.get_discover_overlay_texture()
	if is_instance_valid(overlay_texture):
		texture_rect_seasonal_overlay.texture = overlay_texture
		texture_rect_seasonal_overlay.visible = true
	if not is_visible_in_tree():
		return
	var audio_stream := Global.seasonal_skin_manager.get_discover_audio_stream()
	if (
		is_instance_valid(audio_stream)
		and Global.music_player.get_current_music() != SEASONAL_MUSIC_NAME
	):
		_music_before_seasonal = Global.music_player.get_current_music()
		Global.music_player.play_stream(audio_stream, SEASONAL_MUSIC_NAME)


## Swaps the home-tab featured carousel's query tag between "featured" and "season" to match
## SeasonalSkinManager (issue #3025) — content ops tags places "season" for the duration instead
## of a separate flag. Falls back to "featured" if nothing's tagged "season" yet (e.g. ops hasn't
## caught up with content), so the carousel is never left empty. No-op once already on the right
## tag, so a re-show doesn't re-fetch for nothing.
func _apply_seasonal_featured_tag() -> void:
	if not is_instance_valid(places_featured):
		return
	var season_active := Global.seasonal_skin_manager.is_seasonal_skin_active()
	var tag := SEASONAL_FEATURED_TAG if season_active else DEFAULT_FEATURED_TAG
	if places_featured.fetch_tag == tag:
		return
	places_featured.fallback_fetch_tag = DEFAULT_FEATURED_TAG if season_active else ""
	places_featured.fetch_tag = tag
	places_featured.fetch()


## Android-only counterpart of the low-spec-iPhone warning below: shows the "device no longer
## supported" (#2936, re-shows on a day-based schedule) or "limited performance" (#2935, shows
## once ever) modal, matching the approved Figma (both show over this same Discover screen). The
## SoC/RAM decision was already fetched in lobby.gd before boot reached here —
## DeviceSupportCoordinator.check() is a synchronous read of that cached result. Takes priority
## over the guest-upgrade nudge (#2372) — see _async_show_then_resume_nudge() below.
func _show_device_support_modal_if_needed() -> void:
	if not DclAndroidPlugin.is_available():
		return
	# One real evaluation per process lifetime — see the var's own comment for why.
	if _device_support_modal_resolved_this_session:
		return

	var deep_link: DclParseDeepLink = Global.deep_link_obj
	var force_end_of_support: bool = (
		(deep_link != null and deep_link.end_of_device_support_warning)
		or Global.cli.end_of_device_support_warning
	)
	var force_below_minspec: bool = (
		(deep_link != null and deep_link.below_minspec_warning) or Global.cli.below_minspec_warning
	)

	var status: DeviceSupportCoordinator.Status = DeviceSupportCoordinator.check()
	var config: ConfigData = Global.get_config()

	# End-of-support always wins over below-minspec on a device that matches both rules.
	if force_end_of_support or status == DeviceSupportCoordinator.Status.END_OF_SUPPORT:
		if (
			not force_end_of_support
			and not DeviceSupportCoordinator.is_end_of_support_modal_due(
				config.end_of_device_support_modal_shown_count,
				config.end_of_device_support_first_detected_unix
			)
		):
			return
		_device_support_modal_resolved_this_session = true
		_async_show_then_resume_nudge(true, force_end_of_support)
		return

	if force_below_minspec or status == DeviceSupportCoordinator.Status.BELOW_MINSPEC:
		if not force_below_minspec and config.below_minspec_modal_shown:
			return
		_device_support_modal_resolved_this_session = true
		_async_show_then_resume_nudge(false, force_below_minspec)


## Suppresses UpgradeNudgeCoordinator (synchronously, before this function's first await — see the
## call site in _on_visibility_changed()), shows the given device-support modal, waits for it to
## be fully dismissed (current_modal is queue_free()'d on close, so tree_exited fires), then lets
## the nudge evaluate normally. The cadence-persisting writes (shown_count / below_minspec_shown)
## happen here, after the modal is confirmed on screen — not in the caller before this even runs —
## so a creation failure can't silently burn below-minspec's only-ever chance to show.
func _async_show_then_resume_nudge(is_end_of_support: bool, forced: bool) -> void:
	Global.upgrade_nudge_coordinator.suppress_until_cleared("device_support", self)
	if is_end_of_support:
		await Global.modal_manager.async_show_end_of_device_support_modal()
	else:
		await Global.modal_manager.async_show_below_minspec_modal()
	# Plain is_instance_valid(), not NodeGuard.is_alive(): a modal that never got created (a load
	# failure, not a freed-node race) is an expected outcome here, not the kind of stale-node
	# event NodeGuard's Sentry metric exists to catch.
	var modal: Modal = Global.modal_manager.current_modal
	if is_instance_valid(modal):
		if not forced:
			var config: ConfigData = Global.get_config()
			if is_end_of_support:
				config.end_of_device_support_modal_shown_count = (
					DeviceSupportCoordinator
					. end_of_support_catch_up_shown_count(
						config.end_of_device_support_first_detected_unix
					)
				)
			else:
				config.below_minspec_modal_shown = true
			config.save_to_settings_file()
		await modal.tree_exited
	Global.upgrade_nudge_coordinator.resume("device_support", self)


func _show_low_spec_warning_if_needed():
	# Skip if already shown this session
	if _low_spec_warning_shown:
		return

	var deeplink_warning = Global.deep_link_obj and Global.deep_link_obj.low_spec_warning
	var is_ftue = not Global.get_config().low_spec_warning_shown
	var is_low_spec = DclIosPlugin.is_available() and DclIosPlugin.is_low_spec_iphone()

	# Show if: deep link forces it OR (FTUE and low-spec device)
	if not deeplink_warning and not (is_ftue and is_low_spec):
		return

	_low_spec_warning_shown = true

	# Persist FTUE flag (not for deep link bypass)
	if is_ftue and is_low_spec:
		Global.get_config().low_spec_warning_shown = true
		Global.get_config().save_to_settings_file()

	Global.metrics.track_screen_viewed("MINSPEC_PROMPT", "")
	Global.modal_manager.async_show_low_spec_iphone_modal()


func _on_search_bar_opened() -> void:
	button_back_to_explorer.show()
	label_title.hide()
	search_container.show()
	container_content.hide()
	search_container.set_keyword_search_text("")
	Global.metrics.track_click_button("SEARCH_SELECT_INPUT", "SEARCH_CLICK", "")
	if button_credits:
		button_credits.hide()
	if guest_upgrade_card:
		guest_upgrade_card.hide()
	if streak_widget_card:
		streak_widget_card.hide()


func _on_search_bar_cleared() -> void:
	search_text = ""
	set_search_filter_text("")
	search_container.stop_suggestions()
	search_container.show()
	search_container.set_keyword_search_text("")
	Global.metrics.track_click_button("SEARCH_ERASE", "SEARCH_CLICK", "")
	if button_credits:
		button_credits.visible = Iap.is_available()


func set_search_filter_text(new_text: String) -> void:
	_generator_statuses.clear()
	if new_text.is_empty():
		friends_online.visible = friends_online.has_items()
		last_visited.visible = last_visited.has_items()
		game_jam.visible = game_jam.has_items()
		places_featured.show()
		places_favorites.visible = places_favorites.has_items()
		places_my_places.visible = places_my_places.has_items()
		new_in_decentraland.visible = new_in_decentraland.has_items()
		places_most_active.title = "DISCOVER_POPULAR"
		if guest_upgrade_card:
			# Don't force it visible — let the card re-evaluate its own upgrade state
			# so already-upgraded users never see it flash (#2483).
			guest_upgrade_card.refresh_visibility()
		if streak_widget_card:
			streak_widget_card.refresh_visibility()
	else:
		friends_online.hide()
		last_visited.hide()
		game_jam.hide()
		places_featured.hide()
		places_favorites.hide()
		places_my_places.hide()
		new_in_decentraland.hide()
		places_most_active.title = "DISCOVER_SCENES"
		if guest_upgrade_card:
			guest_upgrade_card.hide()
		if streak_widget_card:
			streak_widget_card.hide()
	places_most_active.set_search_param(new_text)
	events.set_search_param(new_text)
	_scroll_all_carousels_to_start()


func _scroll_all_carousels_to_start() -> void:
	container_content.reset_position()
	for carousel in [
		friends_online,
		places_featured,
		events,
		last_visited,
		game_jam,
		places_most_active,
		new_in_decentraland,
		places_favorites,
		places_my_places
	]:
		if carousel.has_method("scroll_to_start"):
			carousel.scroll_to_start()


func _on_line_edit_search_bar_text_changed(new_text: String) -> void:
	search_text = new_text
	if not new_text.is_empty() and not search_container.visible:
		search_container.show()
		container_content.hide()
	search_container.set_keyword_search_text(search_text)


func _on_should_show_suggestions_container(should_show: bool) -> void:
	if should_show:
		search_container.show()
		container_content.hide()
	else:
		search_container.hide()
		container_content.show()


func _async_on_line_edit_search_bar_text_submitted(new_text: String) -> void:
	var coordinates := {}
	if PlacesHelper.parse_coordinates(new_text, coordinates):
		new_text = await PlacesHelper.async_get_name_from_coordinates(
			Vector2i(coordinates.x, coordinates.y)
		)
	new_text = new_text.lstrip(" .")
	new_text = new_text.rstrip(" .")
	search_text = new_text
	set_search_filter_text(search_text)
	search_container.stop_suggestions()
	search_container.hide()
	container_content.show()


func _on_event_details_jump_in(parcel_position: Vector2i, realm: String) -> void:
	event_details.hide()
	Global.async_teleport_to(parcel_position, realm)


func _on_event_details_jump_in_world(realm: String) -> void:
	event_details.hide()
	Global.async_join_world(realm)


func _async_handle_event_notification(event_id: String) -> void:
	var url = "https://events.decentraland.org/api/events/" + event_id
	var response = await Global.async_signed_fetch(url, HTTPClient.METHOD_GET, "")

	if response is PromiseError:
		printerr("[Discover] Failed to fetch event data: ", response.get_error())
		_on_error_loading_notification()
		return

	var json: Dictionary = response.get_string_response_as_json()

	if not json.has("data"):
		printerr("[Discover] Invalid event response format")
		_on_error_loading_notification()
		return

	var event_data = json["data"]

	on_event_pressed(event_data)


func _on_error_loading_notification() -> void:
	Global.close_navbar.emit()


func _on_report_loading_status(status: CarrouselGenerator.LoadingStatus, container) -> void:
	_generator_statuses[container] = status
	# Re-hide carousels that the search filter turned off — the carousel's own
	# _on_report_loading_status may have called show() on itself after we hid it.
	if not search_text.is_empty() and container not in _get_active_carousels():
		container.hide()
	_update_global_messages()


func _get_active_carousels() -> Array:
	if search_text.is_empty():
		return [
			friends_online,
			last_visited,
			game_jam,
			places_most_active,
			new_in_decentraland,
			events,
			places_favorites,
		]
	return [places_most_active, events]


func _update_global_messages() -> void:
	%MessageError.hide()
	%MessageNoResultsFound.hide()

	var active := _get_active_carousels()
	var all_finished := true
	var all_error := true
	var any_has_items := false
	var any_with_results := false

	for container in active:
		if not _generator_statuses.has(container):
			all_finished = false
			all_error = false
			continue
		var s = _generator_statuses[container]
		if s == CarrouselGenerator.LoadingStatus.LOADING:
			all_finished = false
			all_error = false
			continue
		if s != CarrouselGenerator.LoadingStatus.ERROR:
			all_error = false
		if s == CarrouselGenerator.LoadingStatus.OK_WITH_RESULTS:
			any_with_results = true
		if container.has_items():
			any_has_items = true

	if any_with_results and not search_text.is_empty():
		if Global.get_config().add_search_history(search_text):
			Global.get_config().save_to_settings_file()

	if not all_finished:
		return

	if not search_text.is_empty():
		var results_count := 0
		var carousels_count := 0
		for container in active:
			if container.has_items():
				carousels_count += 1
				results_count += container.item_container.get_children().size()
		(
			Global
			. metrics
			. track_screen_viewed(
				"SEARCH_SHOW_RESULTS",
				(
					JSON
					. stringify(
						{
							"search_query": search_text,
							"results_count": results_count,
							"carousels_count": carousels_count,
						}
					)
				),
			)
		)
	else:
		# TODO: further define the carousel data format for the DISCOVER screen event
		var carousels_data := _collect_carousel_data()
		if not carousels_data.is_empty():
			(
				Global
				. metrics
				. track_screen_viewed(
					"DISCOVER",
					JSON.stringify({"location": get_ui_location(), "carousels": carousels_data}),
				)
			)

	if all_error:
		%MessageError.show()
	elif not any_has_items:
		%MessageNoResultsFound.show()


func _collect_carousel_data() -> Dictionary:
	var result := {}
	var carousel_keys := _carousel_keys()
	for carousel in carousel_keys:
		var key: String = carousel_keys[carousel]
		if not carousel.visible:
			continue
		var items := []
		var idx := 0
		for child in carousel.item_container.get_children():
			if child is PlaceItem:
				(
					items
					. append(
						{
							"id": child._data.get("id", ""),
							"type": "world" if child._data.get("world", false) else "scene",
							"position": idx,
						}
					)
				)
				idx += 1
		if not items.is_empty():
			result[key] = items

	# Collect featured SnapCarousel data
	if places_featured.visible and places_featured.get_card_count() > 0:
		var featured_items := []
		var cards = places_featured.get_cards()
		for i in cards.size():
			var card = cards[i]
			if card.has_method("get_place_data"):
				var data: Dictionary = card.get_place_data()
				(
					featured_items
					. append(
						{
							"id": data.get("id", ""),
							"type": "world" if PlacesHelper.is_world(data) else "scene",
							"position": i,
						}
					)
				)
		if not featured_items.is_empty():
			result["featured"] = featured_items

	return result


func _async_on_keyword_selected(keyword: SearchSuggestions.Keyword) -> void:
	(
		Global
		. metrics
		. track_click_button(
			"SEARCH_TAP_SUGGESTION",
			"SEARCH_CLICK",
			JSON.stringify({"search_query": search_text, "suggestion_text": keyword.keyword}),
		)
	)
	var search_keyword := keyword.keyword
	if keyword.type == SearchSuggestions.KeywordType.COORDINATES:
		search_keyword = await PlacesHelper.async_get_name_from_coordinates(keyword.coordinates)
	search_bar.text = search_keyword
	search_text = search_keyword
	set_search_filter_text(search_keyword)
	search_container.stop_suggestions()
	search_container.hide()
	container_content.show()


func _on_button_back_to_explorer_pressed() -> void:
	if not search_bar.closed:
		Global.metrics.track_click_button("SEARCH_GOBACK", "SEARCH_CLICK", "")
		search_bar.close_searchbar()
		search_text = ""
		set_search_filter_text("")
		search_container.stop_suggestions()
		search_container.hide()
		container_content.show()
		label_title.show()
		if button_credits:
			button_credits.visible = Iap.is_available()
		if not Global.get_explorer():
			button_back_to_explorer.hide()
		return

	if Global.get_explorer():
		if Global.modal_manager.reshow_ban_modal():
			return
		Global.close_menu.emit()
		Global.set_orientation_landscape()
