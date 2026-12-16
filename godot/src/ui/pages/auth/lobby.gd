class_name Lobby
extends Control
## Lobby entry flow controller.
##
## Panel mapping (Figma screen -> Godot node):
##   VERSION_UPGRADE     -> %VersionUpgrade       (update / not now)
##   ACCOUNT_HOME        -> %AccountHome           (play as guest / sign in)
##   AUTH_HOME           -> %SignIn step1          (auth provider buttons)
##   AUTH_BROWSER_OPEN   -> %SignIn step2          (spinner + cancel)
##   AVATAR_CUSTOMIZE    -> %AvatarCustomize        (backpack avatar editor)
##   AVATAR_NAMING       -> %AvatarNaming           (choose-name mode)
##   COMEBACK            -> %RestoreAndChooseName  (restore mode: welcome back)
##   DCL_SPLASH          -> SplashOverlay autoload  (global spinner)
##   DISCOVER_FTUE       -> %DiscoverFtue            (first time user experience)
##
## Auth flow (Create Account / Sign In only changes the label):
##   ATT (iOS) -> EULA -> ACCOUNT_HOME -> AUTH_HOME -> (auth)
##     - profile exists  -> COMEBACK (Welcome Back) + push prompt -> Explorer
##     - no profile      -> AVATAR_CREATE -> AVATAR_NAMING + push prompt -> FTUE -> Explorer
##
## Returning user (has session):
##   ATT (iOS) -> EULA check -> push prompt -> Explorer (direct, no Welcome Back)

signal change_scene(new_scene_path: String)

const EXPLORER_SCENE := "res://src/ui/explorer.tscn"

const FTUE_PLACE_ID: String = "780f04dd-eba1-41a8-b109-74896c87e98b"
# Remote switch (#3589): a new player with no campaign to boot into goes to Discover instead of
# the FTUE carousel or its single place. Off while the flags have not loaded.
const FLAG_FTUE_SKIP_TO_DISCOVER := "ftue-skip-to-discover"
const LOGO_TAP_TIMEOUT: float = 0.5  # seconds to reset tap count
# Guest-login (thirdweb) can hang on a flaky network and leave the user stuck on
# the "Getting you ready..." screen forever. Cap the wait and surface a retry.
const GUEST_LOGIN_TIMEOUT_SEC: float = 20.0
## [opening, waiting] key pairs for the auth hand-off step.
## Resumed cold-start sign-in: the browser round-trip already happened, so there is no
## "waiting" state to fall back to — a one-element pair leaves the title alone on focus-out.
const BG_GRADIENT = preload("res://assets/backgrounds/gradient-background.png")
const BG_DISCOVER = preload("res://assets/backgrounds/photo-background.png")
const BG_AVATAR = preload("res://assets/backgrounds/gradient-background.tres")

var is_creating_account: bool = false

var current_profile: DclUserProfile
var guest_account_created: bool = false

var waiting_for_new_wallet: bool = false
var ready_for_redirect_by_deep_link: bool = false

var loading_first_profile: bool = false
var current_screen_name: String = ""

# Debug-only "reset guest wallet" button, created at runtime in non-prod and
# revealed alongside the disposable-account button by the secret logo double-tap.
var button_reset_guest_debug: Button = null

## Which [opening, waiting] pair the current hand-off step is showing.
var _auth_target_keys: Array[TranslationKey] = []

var _skip_lobby: bool = false
var _skip_lobby_to_menu: bool = false
# Re-entrancy guard: several paths (sign-in close, profile change, late deep_link_received)
# can all try to redirect on the same cold-start deeplink. Only the first wins.
var _redirecting_by_deep_link: bool = false
# True while finishing a sign-in resumed from a parked `?signin=` deep-link token (#2644).
# Read by _on_auth_error to recover the session that _ready skipped for it.
var _resumed_signin_from_deep_link: bool = false
# True while _ready is committed to restoring the stored session but still suspended on the
# IAP env await, where neither flag below is set yet.
var _recovering_session: bool = false
var _last_panel: Control = null
var _playing: String
var _logo_tap_count: int = 0
var _logo_tap_timer: float = 0.0
var _avatar_preview_defaults: Dictionary = {}
var _discard_edit_confirmed = false

# Monotonic token for the guest-login watchdog. Bumped on every attempt (and on
# failure) so a stale watchdog can't clobber a newer attempt. See the watchdog.
var _guest_login_attempt: int = 0
# Screen the current guest-login attempt waits on; the watchdog fails it if still there.
var _guest_login_screen: String = ""

@onready var control_main = %Main
@onready var dcl_line_edit: VBoxContainer = %DclLineEdit
@onready var control_version_upgrade = %VersionUpgrade
@onready var control_signin = %SignIn
@onready var control_account_home = %AccountHome
@onready var control_account_home_loading = %AccountHomeLoading
@onready var control_avatar_create = %AvatarCreate
@onready var preset_carousel: PresetAvatarCarousel = %PresetAvatarCarousel
@onready var control_avatar_customize = %AvatarCustomize
@onready var control_avatar_naming: Control = %AvatarNaming
@onready var control_comeback: Control = %Comeback
@onready var background: TextureRect = %Background
@onready var container_sign_in_step1 = %VBoxContainer_SignInStep1
@onready var container_sign_in_step2 = %VBoxContainer_SignInStep2
@onready var sign_in_with_email: SignInWithEmail = %SignInWithEmail
@onready var auth_spinner_container = %VBoxContainer_AuthSpinner
@onready var auth_error_container = %VBoxContainer_AuthError
@onready var auth_error_label_main = %AuthErrorLabel
@onready var auth_error_label_code = %AuthErrorCodeLabel
@onready var button_cancel = %Button_Cancel
@onready var label_step2_title: Label = %Label_Step2_Title
@onready var button_try_again: Button = %Button_TryAgain
@onready var avatar_preview_container_avatar_create: Control = %AvatarPreviewContainer_AvatarCreate
@onready var avatar_preview_container_comeback: Control = %AvatarPreviewContainer_Comeback
@onready var avatar_preview_container_avatar_naming: Control = %AvatarPreviewContainer_AvatarNaming
@onready var avatar_preview: AvatarPreview = %AvatarPreview
@onready var avatar_loading: MarginContainer = %AvatarLoadingContainer
@onready var button_lets_go = %Button_LetsGo
@onready var backpack = %Backpack
@onready var label_signed_as_name: Label = %Label_SignedAsName
@onready var button_play_as_guest: Button = %Button_PlayAsGuest
@onready var button_enter_as_disposable_account: Button = %Button_EnterAsDisposableAccount
@onready var button_back: Button = %Button_Back
@onready var sign_in_title: Label = %SignInTitle
@onready var label_version = %Label_Version
@onready var control_discover_ftue = %DiscoverFtue
@onready var ftue_screen = %DiscoverFtue/FTUE
@onready var control_with_discover_bg = [control_account_home, control_account_home_loading]

## [opening, waiting] key pairs for the auth hand-off step. The resumed cold start has no
## waiting state, so its one-element list leaves the title alone on focus-out.
static var browser_target_keys: Array[TranslationKey] = TranslationKey.many(
	["AUTH_BROWSER_OPENING", "AUTH_BROWSER_WAITING"]
)
static var metamask_target_keys: Array[TranslationKey] = TranslationKey.many(
	["AUTH_WALLET_OPENING_METAMASK", "AUTH_WALLET_WAITING_METAMASK"]
)
static var deeplink_target_keys: Array[TranslationKey] = TranslationKey.many(
	["AUTH_DEEPLINK_FINISHING"]
)


func set_background(texture: Texture2D) -> void:
	background.texture = texture
	background.show()


func show_panel(child_node: Control, subpanel: Control = null):
	# #2386: reaching show_panel means we're revealing interactive content, so dismiss the
	# global startup splash overlay (the splash no longer routes through show_panel).
	SplashOverlay.fade_out()
	if control_with_discover_bg.has(child_node):
		set_background(BG_DISCOVER)
	elif child_node == control_avatar_naming or child_node == control_avatar_create:
		set_background(BG_AVATAR)
	else:
		set_background(BG_GRADIENT)

	for child in control_main.get_children():
		child.hide()

	child_node.show()

	if _last_panel != null:
		_last_panel.hide()
		_last_panel = null

	if subpanel != null:
		subpanel.show()
		_last_panel = subpanel


func track_lobby_screen(screen_name: String):
	current_screen_name = screen_name
	Global.metrics.track_screen_viewed(screen_name, "")
	Global.metrics.flush.call_deferred()


func show_comeback_screen():
	track_lobby_screen("COMEBACK")
	button_back.hide()
	show_panel(control_comeback)
	avatar_preview.reparent(avatar_preview_container_comeback)
	_restore_avatar_preview_defaults()
	_request_notification_permission_if_needed()


# gdlint:ignore = async-function-name
func show_avatar_naming_screen():
	track_lobby_screen("AVATAR_NAMING")
	button_back.show()
	show_panel(control_avatar_naming)
	_request_notification_permission_if_needed()
	avatar_preview.reparent(avatar_preview_container_avatar_naming)
	_restore_avatar_preview_defaults()
	_set_random_name()
	if current_profile:
		_show_avatar_loading()
		await avatar_preview.avatar.async_update_avatar_from_profile(current_profile)
	_show_avatar_preview()


func show_dcl_splash_screen():
	current_screen_name = "DCL_SPLASH"
	button_back.hide()
	# #2386: the splash now lives in the global SplashOverlay autoload, which persists across
	# scene changes (no per-scene DclSplash, no gray swap flash). Show the spinner state.
	SplashOverlay.show_spinner()


func show_version_upgrade_screen():
	track_lobby_screen("VERSION_UPGRADE")
	button_back.hide()
	show_panel(control_version_upgrade)


func _accept_eula() -> void:
	# Idempotent: only accept (and fire the one-shot analytics Key Event) when the
	# stored T&C version is older than the current one. Lets us call this from every
	# commit point (Play-as-Guest, sign-in tap, wallet_connected) without re-firing.
	if Global.get_config().terms_and_conditions_version == Global.TERMS_AND_CONDITIONS_VERSION:
		return
	if Global.analytics_controller != null:
		Global.analytics_controller.on_eula_accepted_locally()
	Global.get_config().terms_and_conditions_version = Global.TERMS_AND_CONDITIONS_VERSION
	Global.get_config().save_to_settings_file()


func show_account_home_screen():
	track_lobby_screen("ACCOUNT_HOME")
	button_back.hide()
	show_panel(control_account_home)


func show_account_home_loading_screen():
	# Guest account creation in progress ("Getting you ready..."). Tracked as
	# ACCOUNT_GUEST_CREATE per the Entry Flow metrics taxonomy (issue #2377).
	track_lobby_screen("ACCOUNT_GUEST_CREATE")
	button_back.hide()
	show_panel(control_account_home_loading)


func _request_notification_permission_if_needed():
	if not Global.is_mobile() or Global.is_virtual_mobile():
		return
	# Shown over the Let's Go screens (#3183): Avatar Naming for a new player, Welcome Back
	# for a returning one, and on restore for a saved session, which skips both.
	# NotificationsManager enforces the has-permission + cooldown guards (and skips the
	# spurious-reject re-prompt loop on Android).
	if NotificationsManager.has_local_notification_permission():
		return
	NotificationsManager.request_local_notification_permission(current_screen_name)
	# Listen for the result (especially for iOS async flow)
	if not NotificationsManager.local_notification_permission_changed.is_connected(
		_on_notification_permission_result
	):
		NotificationsManager.local_notification_permission_changed.connect(
			_on_notification_permission_result
		)


func _on_notification_permission_result(_granted: bool):
	# Disconnect after first result
	if NotificationsManager.local_notification_permission_changed.is_connected(
		_on_notification_permission_result
	):
		NotificationsManager.local_notification_permission_changed.disconnect(
			_on_notification_permission_result
		)


func get_auth_home_screen_name():
	if Global.is_ios():
		return "AUTH_HOME_IOS"
	if Global.is_android():
		return "AUTH_HOME_ANDROID"

	return "AUTH_HOME_DESKTOP"


func show_auth_home_screen():
	track_lobby_screen(get_auth_home_screen_name())
	container_sign_in_step1.show()
	container_sign_in_step2.hide()
	button_back.show()
	show_panel(control_signin)


## Show the "opening the browser / wallet" step.
##
## `target_keys` is the [opening, waiting] key pair for whatever is being opened. Two states are
## needed because once the external app takes the foreground the client is no longer *opening*
## anything — it is waiting for the user to come back (see _notification below).
func show_auth_browser_open_screen(
	target_keys: Array[TranslationKey] = browser_target_keys, auth_method: String = ""
):
	current_screen_name = "AUTH_BROWSER_OPEN"
	var extra := JSON.stringify({"method": auth_method}) if not auth_method.is_empty() else ""
	Global.metrics.track_screen_viewed("AUTH_BROWSER_OPEN", extra)
	Global.metrics.flush.call_deferred()
	container_sign_in_step1.hide()
	container_sign_in_step2.show()
	button_back.hide()
	show_panel(control_signin)

	_auth_target_keys = target_keys
	label_step2_title.text = target_keys[0].raw()
	label_step2_title.show()
	auth_error_container.hide()
	auth_spinner_container.show()
	button_cancel.show()
	button_try_again.hide()


func show_auth_email_screen():
	track_lobby_screen("AUTH_OTP_START")
	sign_in_with_email.setup()
	button_back.show()
	show_panel(sign_in_with_email)


## Shows the FTUE, or skips it when there is a single place to discover: a one-card carousel
## would only ask the user to confirm the obvious, so the launch boots straight into it (#3022).
## Decided on the list prefetched since Avatar Create and never awaited: a list still in
## flight, or anything failing on the way, falls through to the screen.
func _async_show_discover_ftue_screen(campaign_resolution: Dictionary) -> void:
	var places: Array[Dictionary] = ftue_screen.get_prefetched_places()
	if places.size() == 1:
		var place: Dictionary = places[0]
		var booted := await _async_boot_explorer_at(
			PlacesHelper.get_position_and_realm(place), PlacesHelper.is_world(place)
		)
		var payload := {"place_id": place.get("id", ""), "booted": booted}
		payload.merge(CampaignResolution.metrics_context(campaign_resolution))
		Global.metrics.track_screen_viewed("DISCOVER_FTUE_BYPASS", JSON.stringify(payload))
		# A declined boot may have changed scene on its way out (the pre-boot gate routes a
		# private world to Discover), freeing this lobby before the await returns.
		if booted or not is_inside_tree():
			return

	current_screen_name = "DISCOVER_FTUE"
	button_back.hide()
	# Carries only the metrics context — the screen itself is the unchanged default FTUE.
	ftue_screen.set_campaign_context(campaign_resolution)
	if current_profile:
		ftue_screen.set_username(current_profile.get_name())
	show_panel(control_discover_ftue)
	ftue_screen.show_places()


## Entry point to the first-time experience, after the profile deploy. An install attributed
## to a campaign boots straight into the scene the ad sold; anything that does not resolve
## falls through to today's FTUE, which stays the default path, not a degraded one, or to
## Discover when FLAG_FTUE_SKIP_TO_DISCOVER is on.
func _async_start_ftue() -> void:
	var resolution := await Global.campaigns.async_resolve_pending()
	# That await can suspend for tens of seconds (attribution, then the map). Anything that
	# changes scene meanwhile frees this lobby, and resuming onto it would touch a freed node.
	if not is_inside_tree():
		return
	var campaign: Dictionary = resolution.get("campaign", {})

	if not campaign.is_empty():
		var boot_failure := await _async_try_boot_into_campaign_target(campaign, resolution)
		if boot_failure.is_empty():
			# The boot is committed, so the campaign is spent: one per install.
			Global.campaigns.mark_consumed()
			return
		# The boot may have changed scene on its way out (the pre-boot gate routes a private
		# world to Discover), freeing this lobby before the await returns.
		if not is_inside_tree():
			return
		# Falls back to the FTUE naming why, and deliberately does NOT consume: the target is
		# server-side data, so a corrected one can still land instead of a typo burning it.
		resolution["fallback_reason"] = boot_failure
		resolution["campaign"] = {}

	if _is_ftue_skipped_to_discover():
		Global.metrics.track_screen_viewed(
			"DISCOVER_FTUE_SKIPPED", JSON.stringify(CampaignResolution.metrics_context(resolution))
		)
		# The SKIP button's exit: Discover, or a pending cold-start deeplink.
		async_close_sign_in()
		return

	await _async_show_discover_ftue_screen(resolution)


func _is_ftue_skipped_to_discover() -> bool:
	return Global.feature_flags.is_enabled(FLAG_FTUE_SKIP_TO_DISCOVER, false)


## Boots the explorer into the campaign target. Returns "" when committed, otherwise the
## fallback reason to report.
func _async_try_boot_into_campaign_target(campaign: Dictionary, resolution: Dictionary) -> String:
	var position_and_realm := CampaignResolution.target_position_and_realm(campaign)
	if position_and_realm.is_empty():
		push_warning("[CAMPAIGN] unusable target, falling back to FTUE: " + str(campaign))
		return CampaignResolution.FALLBACK_UNUSABLE_TARGET

	Global.metrics.track_screen_viewed(
		"CAMPAIGN_BYPASS", JSON.stringify(CampaignResolution.metrics_context(resolution))
	)

	# Awaited because its answer decides the return: firing and assuming success would spend
	# the token on a launch that never reached the target, leaving no FTUE and no campaign.
	var is_world := CampaignResolution.is_world_target(campaign)
	if await _async_boot_explorer_at(position_and_realm, is_world):
		return ""
	return CampaignResolution.FALLBACK_BOOT_DECLINED


## Boots the explorer at a [position, realm] pair. Returns whether the boot committed.
##
## Routes through the shared cold-start deeplink path on purpose: it applies the pre-boot
## private-world gate (#2569) and explorer.gd already reads realm/location off deep_link_obj.
## Reproducing either here would fork two behaviours that must stay identical.
func _async_boot_explorer_at(position_and_realm: Array, is_world: bool) -> bool:
	# Snapshotted: the write below is on the shared deep_link_obj, so a redirect already in
	# flight would read this destination instead of its own if this one declines.
	var previous_realm: String = Global.deep_link_obj.realm
	var previous_location: Vector2i = Global.deep_link_obj.location

	if is_world:
		Global.deep_link_obj.realm = position_and_realm[1]
		Global.deep_link_obj.location = Vector2i.MAX
	else:
		Global.deep_link_obj.realm = ""
		Global.deep_link_obj.location = position_and_realm[0]

	if await _async_redirect_by_deep_link():
		return true

	Global.deep_link_obj.realm = previous_realm
	Global.deep_link_obj.location = previous_location
	return false


func async_show_avatar_create_screen():
	track_lobby_screen("AVATAR_CREATE")
	# Ahead of the FTUE gate, so deciding the single-place bypass never waits on the network.
	if not _is_ftue_skipped_to_discover():
		ftue_screen.prefetch_places()
	button_back.show()
	show_panel(control_avatar_create)
	avatar_preview.reparent(avatar_preview_container_avatar_create)
	_set_avatar_preview_centered()
	avatar_preview.anchors_preset = Control.PRESET_FULL_RECT
	avatar_preview.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	avatar_preview.size_flags_vertical = Control.SIZE_EXPAND_FILL
	var profile = Global.player_identity.get_mutable_profile()
	if profile:
		current_profile = profile
		_show_avatar_loading()
		await avatar_preview.avatar.async_update_avatar_from_profile(current_profile)
	_show_avatar_preview()


# gdlint:ignore = async-function-name
func show_avatar_edit_screen():
	track_lobby_screen("AVATAR_CUSTOMIZE")
	button_back.show()
	backpack.hide_background = false
	show_panel(control_avatar_customize)
	if current_profile:
		Global.player_identity.set_profile(current_profile)
		await get_tree().process_frame
		await get_tree().process_frame
	backpack.request_update_avatar = true
	backpack.request_show_wearables = true


func _on_button_edit_avatar_pressed():
	Global.metrics.track_click_button("EDIT", "AVATAR_CREATE", "")
	show_avatar_edit_screen()


func _on_button_avatar_create_next_pressed():
	Global.metrics.track_click_button("NEXT", "AVATAR_CREATE", "")
	show_avatar_naming_screen()


# gdlint:ignore = async-function-name
func _on_preset_selected(preset_data: Dictionary) -> void:
	if preset_data.is_empty() or current_profile == null:
		return

	Global.metrics.track_click_button(
		"PRESET_SELECT",
		"AVATAR_CREATE",
		JSON.stringify({"avatar_id": preset_data.get("avatar_id", -1)})
	)

	var avatar = current_profile.get_avatar()
	avatar.set_body_shape(preset_data.get("body_shape", ""))

	var wearables = PackedStringArray()
	for w in preset_data.get("wearables", []):
		wearables.append(w)
	avatar.set_wearables(wearables)

	var skin = preset_data.get("skin_color", {})
	if not skin.is_empty():
		avatar.set_skin_color(Color(skin.r, skin.g, skin.b, skin.get("a", 1.0)))

	var hair = preset_data.get("hair_color", {})
	if not hair.is_empty():
		avatar.set_hair_color(Color(hair.r, hair.g, hair.b, hair.get("a", 1.0)))

	var eyes = preset_data.get("eye_color", {})
	if not eyes.is_empty():
		avatar.set_eyes_color(Color(eyes.r, eyes.g, eyes.b, eyes.get("a", 1.0)))

	current_profile.set_avatar(avatar)
	_show_avatar_loading()
	await avatar_preview.avatar.async_update_avatar_from_profile(current_profile)
	_show_avatar_preview()


# ADR-290: Snapshots no longer uploaded
func async_close_sign_in():
	if _should_go_to_explorer_from_deeplink():
		_async_redirect_by_deep_link()
		return

	if Global.is_xr():
		change_scene.emit("res://src/ui/components/organisms/menu/menu.tscn")
	else:
		get_tree().change_scene_to_file("res://src/ui/components/organisms/menu/menu.tscn")


# gdlint:ignore = async-function-name
func _ready():
	print("[Startup] lobby._ready start: %dms" % (Time.get_ticks_msec() - Global._startup_time))
	# Back on a clean screen — release the sign-out re-entrancy guard so a future
	# logout can run (no-op on normal startup, where it is already false).
	Global._signing_out = false
	label_version.set_text(DclGlobal.get_version_with_env())
	button_enter_as_disposable_account.visible = false

	_avatar_preview_defaults = {
		"margin_top": avatar_preview.preview_margin_top,
		"margin_bottom": avatar_preview.preview_margin_bottom,
		"margin_left": avatar_preview.preview_margin_left,
		"margin_right": avatar_preview.preview_margin_right,
		"snap_top": avatar_preview.snap_top_to_viewport,
		"top_node": avatar_preview.top_node_margin,
		"bottom_node": avatar_preview.bottom_node_margin,
		"anchors_preset": avatar_preview.anchors_preset,
		"size_flags_h": avatar_preview.size_flags_horizontal,
		"size_flags_v": avatar_preview.size_flags_vertical,
	}

	backpack.avatar_preview.snap_top_to_viewport = true

	avatar_loading.hide()
	avatar_preview.avatar.avatar_loaded.connect(_on_avatar_preview_loaded)

	# Secret guest mode: double-tap logo when not in prod
	_setup_debug_reset_guest_button()
	preset_carousel.preset_selected.connect(_on_preset_selected)

	# Lobby fires onboarding/auth events one at a time — ship them on a snappy 2s cadence.
	# Menu/Explorer restore the default 10s when leaving the lobby.
	Global.metrics.set_flush_interval(2.0)

	Global.music_player.play.call_deferred(MusicPlayer.LOBBY_MUSIC)

	var login = %Login

	ready_for_redirect_by_deep_link = false
	Global.deep_link_router.deep_link_received.connect(_on_deep_link_received)

	login.set_lobby(self)
	sign_in_with_email.set_lobby(self)
	login.show()

	show_dcl_splash_screen()
	var startup_time_ms: int = Time.get_ticks_msec() - Global._startup_time
	print("[Startup] lobby.show_dcl_splash_screen: %dms" % startup_time_ms)

	# Hardware row for this launch (#3033). Queued before the gates below so a forced update or
	# a crash later still leaves a trace. The gate re-reads the cached device-support verdict.
	var device_support: DeviceSupportCoordinator.Status = await (
		DeviceSupportCoordinator.async_check()
	)
	Global.metrics.track_system_info_report(
		DeviceSupportCoordinator.report_verdict(device_support),
		DeviceSupportCoordinator.normalized_soc()
	)

	if Global.is_mobile():
		var gate_decision: String = await _async_run_device_support_and_version_gate()
		if gate_decision == "hard":
			# The overlay replaces the startup splash and blocks all interaction.
			return

	# iOS tracking prompt (#3183): over the splash, before login and before any other system
	# prompt, so a returning player has answered it before Welcome Back as well.
	await TrackingAuthorization.async_request_if_needed()

	# Track startup metric for analytics
	var startup_data := {"startup_time_ms": startup_time_ms, "platform": OS.get_name()}
	Global.metrics.track_screen_viewed("START", JSON.stringify(startup_data))

	# Run hardware benchmark AFTER loading screen is visible to avoid black screen
	# on iOS fresh install (Metal shader compilation can take 10-20s)
	# `skip-hw-benchmark=1` deeplink: dev builds re-run the benchmark every boot
	# (re-picking the graphic profile mid scene-load), which skews load timings.
	var skip_hw_benchmark: bool = (
		Global.deep_link_obj != null and Global.deep_link_obj.params.has("skip-hw-benchmark")
	)
	if Global.should_run_first_launch_benchmark() and not skip_hw_benchmark:
		print("[Startup] lobby: triggering first launch benchmark")
		Global.run_first_launch_benchmark()

	UiSounds.install_audio_recusirve(self)
	Global.dcl_tokio_rpc.need_open_url.connect(self._on_need_open_url)
	Global.player_identity.profile_changed.connect(self._async_on_profile_changed)
	Global.player_identity.wallet_connected.connect(self._on_wallet_connected)
	Global.player_identity.auth_error.connect(self._on_auth_error)
	# Covers a signin deep link that lands *after* this point — Android can deliver the
	# launch intent asynchronously, so the cold-start token doesn't always beat us here.
	Global.deep_link_router.deep_link_signin_parked.connect(_on_deep_link_signin_parked)
	Global.deep_link_router.deep_link_signin_completing.connect(_on_deep_link_signin_completing)

	Global.scene_runner.set_pause(true)
	# Parse and compile the explorer's script tree on a worker while the lobby/splash is up;
	# loading it synchronously in go_to_explorer froze the main thread for seconds on iOS.
	ResourceLoader.load_threaded_request(EXPLORER_SCENE)

	if Global.cli.skip_lobby:
		_skip_lobby = true
	if Global.cli.skip_lobby_to_menu:
		_skip_lobby_to_menu = true
	if Global.is_gp_benchmark():
		_skip_lobby = true

	# Preview deeplink: skip the lobby for hot reload development. The signed-in account (or
	# the persistent thirdweb guest) is kept: a disposable wallet would log the creator out
	# and hide their avatar from other clients in the same preview (#2773).
	if not Global.deep_link_obj.preview.is_empty():
		_skip_lobby = true

	# Cold-start sign-in resume (#2644). The user finished the browser flow, the OS had
	# killed us meanwhile, and the deep link brought the token back to this fresh boot.
	# Redeem it now that the auth signals above are connected, and take it over the
	# session-recovery path below: a sign-in the user just completed is fresher intent than
	# whatever is on disk (usually nothing, which is how they ended up signing in). If it
	# fails, _on_auth_error runs the recovery this skipped.
	if await _async_resume_signin_from_deep_link():
		return

	var session_account: Dictionary = Global.get_config().session_account

	if Global.cli.guest_profile or Global.is_gp_benchmark():
		# Mark session as ephemeral so guest data is never persisted to disk,
		# preserving any previously saved wallet session.
		Global.get_config().session_is_ephemeral = true
		# Use assignment instead of clear() to avoid mutating the dictionary in-place.
		# clear() would also corrupt the reference inside settings_file, causing the
		# copy loop in save_to_settings_file() to lose the saved wallet session.
		session_account = {}
		Global.player_identity.create_disposable_account()
		if Global.is_gp_benchmark():
			var fixed_profile := DclUserProfile.randomized_with_seed(1862)
			fixed_profile.set_ethereum_address(Global.player_identity.get_address_str())
			Global.player_identity.set_profile(fixed_profile)
		else:
			Global.player_identity.set_random_profile()
		var random_profile = Global.player_identity.get_profile_or_null()
		if random_profile != null:
			Global.get_config().guest_profile = random_profile.to_godot_dictionary()

	# An App Review install switches to the Option D hybrid env (credits/profile/
	# catalog → .zone). That switch must land BEFORE try_recover_account fetches the
	# profile + credits, or they would load from the wrong backend. Block on the
	# authoritative env resolution here (no-op on non-iOS / once resolved, which is
	# the usual case after the version-gate round-trip). Only when there's a real
	# session to restore — the guest/benchmark flags cleared session_account above; the
	# preview guest login awaits it on its own.
	if not session_account.is_empty():
		_recovering_session = true
		await Iap.async_await_env_resolved()

	# Flag the wallet_connected emission produced by try_recover_account so the analytics
	# controller skips emitting a Firebase `login_success` for it. Safe to call unconditionally:
	# the clear runs deferred and just unblocks the next legitimate fresh login.
	if Global.analytics_controller != null:
		Global.analytics_controller.mark_wallet_connected_as_recovery()
	var recovered := Global.player_identity.try_recover_account(session_account)
	_recovering_session = false
	if recovered:
		loading_first_profile = true
		show_dcl_splash_screen()
	elif _skip_lobby:
		show_dcl_splash_screen()
		if not Global.deep_link_obj.preview.is_empty():
			_async_preview_guest_login()
		else:
			go_to_explorer.call_deferred()
	elif _skip_lobby_to_menu:
		show_dcl_splash_screen()
		get_tree().change_scene_to_file.call_deferred(
			"res://src/ui/components/organisms/menu/menu.tscn"
		)
		# #2386: dismiss the startup splash overlay once the menu scene is up.
		SplashOverlay.fade_out.call_deferred()
	else:
		show_account_home_screen()


func _exit_tree() -> void:
	# #2386: leaving the lobby (to explorer or menu, via any change_scene path) dismisses the
	# global startup splash overlay. Safety net so it can never get stuck covering a new scene.
	SplashOverlay.fade_out()


func _notification(what: int) -> void:
	# Android back button / hardware back
	if what == NOTIFICATION_WM_GO_BACK_REQUEST:
		_handle_back_action()
		return

	if what == NOTIFICATION_APPLICATION_FOCUS_OUT:
		# The external app now has the foreground, so switch "Opening X" to "Waiting for X".
		# Re-rendering from the stored key rather than editing the visible text: a
		# .replace("Opening", ...) matches nothing once the label is translated, and would
		# silently leave the user on "Opening" forever.
		if current_screen_name == "AUTH_BROWSER_OPEN" and _auth_target_keys.size() > 1:
			label_step2_title.text = _auth_target_keys[1].raw()

	# Back from the browser/wallet: the deep link and the session check follow, so show the
	# loading title right away instead of leaving "Waiting for X" up.
	if what == NOTIFICATION_APPLICATION_FOCUS_IN:
		if current_screen_name == "AUTH_BROWSER_OPEN" and _auth_target_keys.size() > 1:
			_on_deep_link_signin_completing()


func _process(delta: float) -> void:
	# Reset logo tap count after timeout
	if _logo_tap_count > 0:
		_logo_tap_timer += delta
		if _logo_tap_timer >= LOGO_TAP_TIMEOUT:
			_logo_tap_count = 0
			_logo_tap_timer = 0.0


# Creates the debug-only "reset guest wallet" button (non-prod only) by cloning
# the disposable-account button so it inherits the SecondaryButton styling. It
# starts hidden and is revealed by the same secret logo double-tap. Cloned
# WITHOUT DUPLICATE_SIGNALS so it doesn't inherit the disposable button's
# pressed → create-disposable-account connection.
func _setup_debug_reset_guest_button() -> void:
	# Only meaningful with the rotate flag on — otherwise the anchor is the
	# device-bound native one and deleting user:// wouldn't change the wallet.
	if DclGlobal.is_production() or not Global.DEBUG_GUEST_ROTATE_ANCHOR_ID:
		return
	if button_reset_guest_debug != null:
		return
	var clone: Button = button_enter_as_disposable_account.duplicate(
		Node.DUPLICATE_GROUPS | Node.DUPLICATE_SCRIPTS
	)
	clone.name = "Button_ResetGuestDebug"
	clone.unique_name_in_owner = false
	clone.visible = false
	clone.text = "RESET GUEST WALLET (DEBUG)"
	clone.pressed.connect(_on_button_reset_guest_debug_pressed)
	button_enter_as_disposable_account.get_parent().add_child(clone)
	button_reset_guest_debug = clone


# Wipes the on-disk guest identity then confirms. The next "Play as guest"
# re-derives a brand-new guest wallet from a freshly minted user:// anchor.
# gdlint:ignore = async-function-name
func _on_button_reset_guest_debug_pressed() -> void:
	var removed := _debug_clear_guest_state()
	push_warning("[guest] debug reset: cleared %d guest state file(s)" % removed)
	var modal = await Global.modal_manager._async_create_modal()
	if not modal:
		return
	modal.set_title(TranslationKey.new("LOBBY_GUEST_WALLET_RESET"))
	modal.set_body_text(
		(
			"Cleared the local guest anchor + session. "
			+ "Tap Play as guest to mint a brand-new guest wallet."
		)
	)
	modal.set_primary_button_text(TranslationKey.new("MENU_OK"))
	modal.show_icon(Modal.MODAL_ALERT_ICON)
	modal.button_secondary.hide()
	modal.hide_url()
	modal.show()
	await modal.button_primary.pressed
	Global.modal_manager.close_current_modal()


# Deletes all on-disk guest identity state via the shared production helper so
# the next "Play as guest" derives a fresh wallet. Returns how many files were
# removed. See Global.clear_guest_device_storage / GUEST_DEVICE_STORAGE_FILES.
func _debug_clear_guest_state() -> int:
	return Global.clear_guest_device_storage()


func go_to_explorer():
	if is_inside_tree():
		# #2386: dismiss the startup splash overlay so the explorer's own loading screen shows.
		SplashOverlay.fade_out()
		var scene: PackedScene = null
		if (
			ResourceLoader.load_threaded_get_status(EXPLORER_SCENE)
			!= ResourceLoader.THREAD_LOAD_INVALID_RESOURCE
		):
			scene = ResourceLoader.load_threaded_get(EXPLORER_SCENE) as PackedScene
		if scene != null:
			get_tree().change_scene_to_packed(scene)
		else:
			get_tree().change_scene_to_file(EXPLORER_SCENE)


## Cold-start deeplink redirect. Booting the explorer straight into a private world the user
## can't enter stranded them in a random Genesis parcel with the "is private" modal on top
## (#2569 review, Android). On mobile, gate the world first: a denied one is handed to the menu
## instead, where the deeplink router surfaces the modal over Discover (matching iOS and the
## in-session behaviour). Everything else — allowed worlds, locations, non-world realms and the
## whole desktop path — boots the explorer exactly as before.
## Returns whether the explorer was actually booted. A false means the redirect was declined
## — the guard was already set, or a private world sent the user to Discover instead — and the
## caller must not treat the destination as reached.
func _async_redirect_by_deep_link() -> bool:
	if _redirecting_by_deep_link:
		return false
	_redirecting_by_deep_link = true

	if Global.is_mobile() and not Global.is_virtual_mobile():
		var realm := Global.deep_link_obj.preview
		if realm.is_empty():
			realm = Global.deep_link_obj.realm
		if (
			not realm.is_empty()
			and not Global.deep_link_obj.is_location_defined()
			and not await Global._async_is_realm_access_allowed(realm)
		):
			# Denied: leave the pending deeplink in place so menu.gd routes it on ready and the
			# router raises the modal over Discover (its precheck reuses this cached decision).
			if is_inside_tree():
				get_tree().change_scene_to_file("res://src/ui/components/organisms/menu/menu.tscn")
			return false

	go_to_explorer()
	return true


## Check if any deeplink parameter should redirect to explorer (preview, realm, or location)
func _should_go_to_explorer_from_deeplink() -> bool:
	return (
		Global.deep_link_obj.is_location_defined()
		or not Global.deep_link_obj.realm.is_empty()
		or not Global.deep_link_obj.preview.is_empty()
	)


func _async_on_profile_changed(new_profile: DclUserProfile):
	current_profile = new_profile
	await avatar_preview.avatar.async_update_avatar_from_profile(new_profile)

	if !new_profile.has_connected_web3():
		Global.get_config().guest_profile = new_profile.to_godot_dictionary()
		Global.get_config().save_to_settings_file()

	if loading_first_profile:
		loading_first_profile = false
		if profile_has_name():
			Global.metrics.update_identity(
				Global.player_identity.get_address_str(), Global.player_identity.is_guest
			)
			await async_close_sign_in()
			return
# gdlint: ignore=no-else-return
		else:
			show_account_home_screen()

	if _skip_lobby:
		go_to_explorer()
	elif _skip_lobby_to_menu:
		get_tree().change_scene_to_file("res://src/ui/components/organisms/menu/menu.tscn")

	if waiting_for_new_wallet:
		waiting_for_new_wallet = false
		if profile_has_name():
			# User has an existing profile: show Welcome Back screen
			label_signed_as_name.set_text(
				tr("AUTH_SIGNED_IN_AS_NAME").format({"name": new_profile.get_name()})
			)
			show_comeback_screen()
			_show_avatar_preview()
			Global.metrics.update_identity(
				Global.player_identity.get_address_str(), Global.player_identity.is_guest
			)
		else:
			# No profile yet: go to avatar customization + naming
			create_guest_account_if_needed()
			_show_avatar_preview()
			async_show_avatar_create_screen()
	else:
		ready_for_redirect_by_deep_link = true
		if _should_go_to_explorer_from_deeplink():
			_async_redirect_by_deep_link()
			return


func _on_need_open_url(url: String, _description: String, use_webview: bool) -> void:
	Global.open_url(url, use_webview)


func _on_wallet_connected(address: String, _chain_id: int, is_guest: bool) -> void:
	# A wallet means the cold-start resume (if that is what got us here) succeeded, so later
	# auth errors in this lobby are ordinary ones and must not trigger the recovery fallback.
	_resumed_signin_from_deep_link = false
	_accept_eula()
	# A restored session goes straight to Discover without a Let's Go screen, so its
	# notification prompt is asked here. Fresh logins get it on Avatar Naming / Welcome Back.
	if loading_first_profile:
		_request_notification_permission_if_needed()
	Global.metrics.update_identity(address, is_guest)
	# Play-as-Guest uses a thirdweb guest wallet whose `is_guest` arg is false; treat
	# any guest session (disposable or non-upgraded thirdweb guest) as login_type "guest".
	var is_guest_session := is_guest or Global.player_identity.is_thirdweb_guest()
	var login_type := "guest" if is_guest_session else "fully_registered"
	Global.metrics.track_screen_viewed("AUTH_SUCCESS", JSON.stringify({"login_type": login_type}))
	Global.metrics.flush.call_deferred()

	Global.get_config().session_account = {}

	var new_stored_account := {}
	if Global.player_identity.get_recover_account_to(new_stored_account):
		Global.get_config().session_account = new_stored_account
	else:
		# Normal for connections without a recoverable ephemeral identity (e.g.
		# first-time connect): session_account stays empty and login proceeds.
		push_warning("[recovery] get_recover_account_to returned false for address=%s" % address)

	Global.get_config().save_to_settings_file()

	# Initialize social service early so Discover can show friends before entering explorer
	if not is_guest:
		Global.social_service.initialize_from_player_identity(Global.player_identity)


func _on_button_update_pressed() -> void:
	Global.metrics.track_click_button("update", current_screen_name, "")
	# TODO: Open the appropriate app store URL based on platform
	if Global.is_ios():
		Global.open_webview_url("https://apps.apple.com/app/decentraland")
	elif Global.is_android():
		Global.open_webview_url(
			"https://play.google.com/store/apps/details?id=org.decentraland.explorer"
		)
	else:
		Global.open_webview_url("https://decentraland.org/download")


func _on_button_not_now_pressed() -> void:
	Global.metrics.track_click_button("not_now", current_screen_name, "")
	show_account_home_screen()


func _on_button_different_account_pressed():
	Global.metrics.update_identity("unauthenticated", false)
	Global.metrics.track_click_button("use_another_account", current_screen_name, "")
	Global.get_config().session_account = {}

	# Unsubscribe from all social service updates before clearing
	Global.social_service.unsubscribe_from_updates()
	Global.social_service.unsubscribe_from_connectivity_updates()
	Global.social_service.unsubscribe_from_block_updates()
	# Drop the gRPC manager so the previous identity's streams don't leak into
	# the next account. initialize_from_player_identity rebuilds it on login.
	Global.social_service.disconnect()

	# Clear the current social blacklist when switching accounts
	Global.social_blacklist.clear_blocked()
	Global.social_blacklist.clear_muted()

	Global.get_config().save_to_settings_file()
	show_auth_home_screen()


func _on_button_continue_pressed():
	Global.metrics.track_click_button("DONE", current_screen_name, "")
	current_profile = Global.player_identity.get_mutable_profile()
	show_avatar_naming_screen()


# gdlint:ignore = async-function-name
func _on_button_lets_go_pressed():
	Global.metrics.track_click_button("LETS_GO", "AVATAR_NAMING", "")
	if dcl_line_edit.line_edit.text.is_empty():
		return

	avatar_preview.hide()
	show_dcl_splash_screen()
	current_profile.set_name(dcl_line_edit.line_edit.text)
	current_profile.set_has_connected_web3(!Global.player_identity.is_guest)
	var avatar := current_profile.get_avatar()

	# ADR-290: Snapshots are no longer generated/uploaded by clients
	current_profile.set_avatar(avatar)

	var promise = ProfileService.async_deploy_profile(current_profile)
	await PromiseUtils.async_awaiter(promise)
	if promise.is_rejected():
		var error: PromiseError = promise.get_data()
		printerr("[Lobby] Profile deploy failed: ", error.get_error())
	else:
		Global.metrics.track_screen_viewed("AUTH_DEPLOY_SUCCESS", "")
		Global.metrics.flush.call_deferred()

		# ADR-290: generate local snapshot so the own profile picture is visible
		# (deploy strips snapshots server-side, so do it after the deploy)
		await Global.snapshot.async_generate_for_avatar(avatar, current_profile)
		current_profile.set_avatar(avatar)
		Global.player_identity.set_profile(current_profile)

	Global.ftue_tutorial_coordinator.mark_new_player()
	await _async_start_ftue()


func _on_button_random_name_pressed():
	Global.metrics.track_click_button("NAME_RANDOMIZE", "AVATAR_NAMING", "")
	_set_random_name()


# Sets a fresh random name WITHOUT firing the NAME_RANDOMIZE click metric. Used on
# screen entry to seed an initial name; the dice button uses _on_button_random_name_pressed.
func _set_random_name():
	dcl_line_edit.set_text_value(RandomGeneratorUtil.generate_unique_name())


func _on_button_go_to_sign_in_pressed():
	Global.metrics.track_click_button("SIGN_IN", "ACCOUNT_HOME", "")
	sign_in_title.text = tr("AUTH_SIGN_IN_TITLE")
	is_creating_account = false
	show_auth_home_screen()


# gdlint:ignore = async-function-name
func _on_button_back_pressed():
	Global.metrics.track_click_button("back", current_screen_name, "")
	if current_screen_name == "AVATAR_CUSTOMIZE":
		await _async_confirm_discard_edit()
		return
	match current_screen_name:
		"AVATAR_CREATE":
			show_account_home_screen()
		"AVATAR_NAMING":
			async_show_avatar_create_screen()
		_:
			show_account_home_screen()


# gdlint:ignore = async-function-name
func _async_confirm_discard_edit() -> void:
	var modal = await Global.modal_manager._async_create_modal()
	if not modal:
		return
	modal.set_title(TranslationKey.new("LOBBY_DISCARD_CHANGES"))
	modal.set_body(TranslationKey.new("LOBBY_DISCARD_BODY"))
	modal.set_primary_button_text(TranslationKey.new("LOBBY_DISCARD"))
	modal.set_secondary_button_text(TranslationKey.new("COMMON_CANCEL"))
	modal.hide_url()
	modal.hide_icon()
	modal.blocker = true
	modal.show()

	_discard_edit_confirmed = false
	modal.button_primary.pressed.connect(_on_discard_confirmed)
	modal.button_secondary.pressed.connect(_on_discard_cancelled)

	await modal.tree_exited

	if _discard_edit_confirmed:
		Global.player_identity.set_profile(current_profile)
		async_show_avatar_create_screen()


func _on_discard_confirmed() -> void:
	_discard_edit_confirmed = true
	Global.modal_manager.close_current_modal()


func _on_discard_cancelled() -> void:
	Global.modal_manager.close_current_modal()


func _handle_back_action():
	match current_screen_name:
		"ACCOUNT_HOME":
			show_account_home_screen()
		"AUTH_HOME_ANDROID", "AUTH_HOME_IOS", "AUTH_HOME_DESKTOP":
			show_account_home_screen()
		"AUTH_BROWSER_OPEN":
			_on_button_cancel_pressed()
		"AVATAR_CREATE":
			show_account_home_screen()
		"AVATAR_CUSTOMIZE", "AVATAR_NAMING":
			async_show_avatar_create_screen()


func _on_button_cancel_pressed():
	Global.metrics.track_click_button("cancel", current_screen_name, "")

	Global.player_identity.abort_try_connect_account()
	# login.gd arms this for every browser sign-in, not just a resumed one. Left set, a
	# completion that won the abort race lands as a Welcome Back for the refused sign-in.
	waiting_for_new_wallet = false

	# _ready returned early past session recovery in favour of the parked token, so cancelling
	# without this leaves the user signed out with a session on disk, unrestored until relaunch.
	if _resumed_signin_from_deep_link:
		_resumed_signin_from_deep_link = false
		if _fall_back_to_stored_session():
			return

	show_auth_home_screen()


func _on_button_try_again_pressed():
	Global.metrics.track_click_button("try_again", current_screen_name, "")

	show_auth_home_screen()


## Redeem a `?signin=` deep-link token that deep_link_router parked because no auth was
## pending in this process — the cold start after the OS killed us mid-browser (#2644).
## Returns true when a sign-in was actually resumed, so _ready can skip the session
## recovery it stands in for. Safe to call twice: the token is handed out only once.
func _async_resume_signin_from_deep_link() -> bool:
	var identity_id: String = Global.deep_link_router.take_pending_signin_identity_id()
	var auth_request_id: String = Global.deep_link_router.take_pending_signin_auth_request_id()
	if identity_id.is_empty():
		return false

	print("[DEEPLINK] Resuming the interrupted sign-in from the parked token")
	_resumed_signin_from_deep_link = true
	# Put the lobby in the state the browser flow would have left it in, so the
	# wallet_connected -> profile_changed chain lands on Welcome Back / avatar creation
	# instead of leaving the user parked on ACCOUNT_HOME with a wallet already connected.
	waiting_for_new_wallet = true
	# Distinct auth_method: AUTH_BROWSER_OPEN is the same screen, but this one is a resumed
	# cold start, and the funnel needs to tell the two apart to measure the fix.
	show_auth_browser_open_screen(deeplink_target_keys, "deeplink_cold_start")
	# Same reason the session-recovery path below awaits it: on an App Review install the
	# hybrid env has to be settled before the profile fetch this kicks off, or the profile
	# loads from the wrong backend. No-op off iOS, and capped at 5s.
	await Iap.async_await_env_resolved()
	Global.player_identity.complete_mobile_connect_account(identity_id, auth_request_id)
	return true


func _on_deep_link_signin_completing() -> void:
	if current_screen_name == "AUTH_BROWSER_OPEN":
		_auth_target_keys = deeplink_target_keys
		label_step2_title.text = deeplink_target_keys[0].raw()


func _on_deep_link_signin_parked() -> void:
	if waiting_for_new_wallet or loading_first_profile or _recovering_session:
		# A second concurrent flow would be invisible to _async_on_profile_changed: whichever
		# profile lands first takes the loading_first_profile branch and returns, so the
		# waiting_for_new_wallet branch never runs. Consume the token rather than leaving it
		# parked for a later lobby — this signal has already fired.
		if not Global.deep_link_router.take_pending_signin_identity_id().is_empty():
			print("[DEEPLINK] Dropping parked signin token: an identity flow is already running")
		return

	_async_resume_signin_from_deep_link()


func _show_auth_error(error_message: String):
	track_lobby_screen("AUTH_ERROR")
	# The only screen setter that skips show_panel, which is where SplashOverlay.fade_out()
	# lives. Idempotent once dismissed.
	SplashOverlay.fade_out()
	auth_spinner_container.hide()
	label_step2_title.text = tr("AUTH_FAILED_TITLE")
	# Errors come from player_identity: mostly server/SDK text, which tr() returns unchanged,
	# plus a few translation keys. An empty error still needs generic copy, not a blank box.
	auth_error_label_main.text = (
		tr(error_message) if not error_message.is_empty() else tr("COMMON_SOMETHING_WENT_WRONG")
	)
	auth_error_label_code.text = ""
	auth_error_container.show()
	button_cancel.hide()
	button_try_again.show()


## Run the session recovery _ready skipped in favour of a parked `?signin=` token (#2644).
## True when one actually started, in which case the caller must not navigate elsewhere.
func _fall_back_to_stored_session() -> bool:
	var session_account: Dictionary = Global.get_config().session_account
	if session_account.is_empty():
		return false

	print("[DEEPLINK] Falling back to the stored session the sign-in resume stood in for")
	waiting_for_new_wallet = false
	# Must precede try_recover_account: it flags the wallet_connected about to be emitted.
	if Global.analytics_controller != null:
		Global.analytics_controller.mark_wallet_connected_as_recovery()

	# Raise the splash only once recovery took, the order _ready uses. try_recover_account is
	# synchronous, so showing it first covers no window — and a declined recovery would then
	# leave the caller drawing its screen under an opaque, input-blocking overlay.
	if not Global.player_identity.try_recover_account(session_account):
		return false

	loading_first_profile = true
	show_dcl_splash_screen()
	return true


func _on_auth_error(error_message: String):
	# A cold-start resume that fails must not strand a user who did have a session: _ready
	# skipped session recovery in favour of the deep-link token (an expired one still fails
	# here), so run the recovery it stood in for instead of showing AUTH_ERROR over nothing.
	if _resumed_signin_from_deep_link:
		_resumed_signin_from_deep_link = false
		if _fall_back_to_stored_session():
			return

	_show_auth_error(error_message)


func create_guest_account_if_needed():
	if not guest_account_created:
		# Don't create a guest account if the user already has a web3 wallet connected
		# (e.g., MetaMask via WalletConnect). Creating a guest account would overwrite
		# the web3 wallet with a random local wallet.
		if (
			not Global.player_identity.is_guest
			and not Global.player_identity.get_address_str().is_empty()
		):
			guest_account_created = true
			return

		Global.get_config().guest_profile = {}
		Global.get_config().save_to_settings_file()
		Global.player_identity.create_disposable_account()
		if is_creating_account:
			Global.player_identity.set_profile(current_profile)
		else:
			Global.player_identity.set_default_profile()
		guest_account_created = true


func profile_has_name():
	var profile = Global.player_identity.get_profile_or_null()
	return profile != null and not profile.get_name().is_empty()


func _on_button_enter_as_disposable_account_pressed():
	Global.metrics.track_click_button("enter_as_disposable_account", current_screen_name, "")
	Global.get_config().guest_profile = {}
	Global.get_config().save_to_settings_file()
	guest_account_created = false
	Global.player_identity.create_disposable_account()
	Global.player_identity.set_default_profile()
	guest_account_created = true
	_show_avatar_preview()
	async_show_avatar_create_screen()


# Returns the guest anchor used to derive the deterministic thirdweb guest
# wallet (see Global.get_device_anchor_id for the full resolution order). With
# DEBUG_GUEST_ROTATE_ANCHOR_ID on it resolves to a resettable per-install UUID in
# `user://`; with it off it's the device-bound native anchor (SSAID/Keychain).
func _get_device_anchor_id() -> String:
	return Global.get_device_anchor_id()


# gdlint:ignore = async-function-name
func _on_button_play_as_guest_pressed():
	Global.metrics.track_click_button("PLAY_GUEST", "ACCOUNT_HOME", "")
	_accept_eula()
	show_account_home_loading_screen()

	waiting_for_new_wallet = true

	# The login is only "done" once the wallet_connected → profile_changed chain
	# navigates us OFF the loading screen — and that whole chain (request, profile
	# fetch, avatar load) can hang on a flaky network. Awaiting the create-guest
	# promise alone doesn't cover that, so arm a screen-state watchdog instead: if
	# we're still on ACCOUNT_GUEST_CREATE after the timeout, bail and offer a retry.
	# A per-attempt token stops a stale watchdog from clobbering a fresh attempt.
	_guest_login_attempt += 1
	var attempt := _guest_login_attempt
	_guest_login_screen = "ACCOUNT_GUEST_CREATE"
	get_tree().create_timer(GUEST_LOGIN_TIMEOUT_SEC).timeout.connect(
		func(): _on_guest_login_watchdog_timeout(attempt)
	)

	var anchor: String = _get_device_anchor_id()
	var guest_promise: Promise = Global.player_identity.async_create_guest_account(anchor)
	var result = await PromiseUtils.async_awaiter(guest_promise)

	# Superseded by a newer attempt, or the watchdog already failed this one.
	if attempt != _guest_login_attempt:
		return

	if result is PromiseError:
		await _fail_guest_login(attempt, result.get_error())
	# On success the profile_changed chain navigates away; the watchdog stays armed
	# and only fires if that never happens.


# Fires GUEST_LOGIN_TIMEOUT_SEC after a guest-login attempt. If we're still stuck
# on the loading screen (navigation never happened), abort and show the retry.
# gdlint:ignore = async-function-name
func _on_guest_login_watchdog_timeout(attempt: int) -> void:
	if attempt != _guest_login_attempt:
		return  # superseded / already handled
	if current_screen_name != _guest_login_screen:
		return  # navigation succeeded — nothing to do
	# Expected on flaky networks (that's why the watchdog exists) — the user gets
	# a retry prompt, so warn instead of erroring into Sentry.
	push_warning(
		"Guest login watchdog: stuck on loading screen after %ss" % GUEST_LOGIN_TIMEOUT_SEC
	)
	await _fail_guest_login(attempt, "Guest login timed out")


# Aborts a stuck/failed guest login: returns to Account Home and shows the retry
# prompt. Bumps the attempt token so neither the watchdog nor the awaited request
# can act on this attempt again. No-op if the attempt was already superseded.
# gdlint:ignore = async-function-name
func _fail_guest_login(attempt: int, reason: String) -> void:
	if attempt != _guest_login_attempt:
		return
	if current_screen_name != _guest_login_screen:
		return
	_guest_login_attempt += 1
	waiting_for_new_wallet = false
	# A preview deeplink that could not sign in is no longer honoured: back to the normal
	# lobby flow, or the next "Play as guest" would skip avatar creation.
	_skip_lobby = false
	# Recoverable — just triggers the retry modal, so keep it out of Sentry.
	push_warning("Guest login failed: " + reason)
	show_account_home_screen()
	await _async_show_guest_login_error()


# gdlint:ignore = async-function-name
func _async_show_guest_login_error() -> void:
	var modal = await Global.modal_manager._async_create_modal()
	if not modal:
		return
	modal.set_title(TranslationKey.new("LOBBY_SOMETHING_WENT_WRONG"))
	modal.set_body(TranslationKey.new("LOBBY_GUEST_SESSION_FAILED"))
	modal.set_primary_button_text(TranslationKey.new("COMMON_TRY_AGAIN"))
	modal.show_icon(Modal.MODAL_ALERT_ICON)
	modal.button_secondary.hide()
	modal.hide_url()
	modal.blocker = true
	modal.show()
	await modal.button_primary.pressed
	Global.modal_manager.close_current_modal()


## Preview deeplink on an install with no session to recover: sign in silently as the
## device-anchored thirdweb guest ("Play as guest" without the lobby), never a disposable
## wallet. On success the profile_changed chain takes the _skip_lobby route into the
## explorer; a failure or a stall shows account home with the guest-login retry prompt.
func _async_preview_guest_login() -> void:
	_guest_login_attempt += 1
	var attempt := _guest_login_attempt
	_guest_login_screen = "DCL_SPLASH"
	get_tree().create_timer(GUEST_LOGIN_TIMEOUT_SEC).timeout.connect(
		func(): _on_guest_login_watchdog_timeout(attempt)
	)

	# Same App Review env invariant as the session recovery in _ready: the guest profile
	# must be fetched from the resolved backend. Bounded, and a no-op off iOS.
	await Iap.async_await_env_resolved()
	if attempt != _guest_login_attempt:
		return

	var guest_promise: Promise = Global.player_identity.async_create_guest_account(
		_get_device_anchor_id()
	)
	var result = await PromiseUtils.async_awaiter(guest_promise)
	if attempt != _guest_login_attempt:
		return
	if result is PromiseError:
		await _fail_guest_login(attempt, result.get_error())


func _set_avatar_preview_centered() -> void:
	avatar_preview.preview_margin_top = 0
	avatar_preview.preview_margin_bottom = 0
	avatar_preview.preview_margin_left = 0
	avatar_preview.preview_margin_right = 0
	avatar_preview.snap_top_to_viewport = false
	avatar_preview.top_node_margin = null
	avatar_preview.bottom_node_margin = null


func _restore_avatar_preview_defaults() -> void:
	avatar_preview.preview_margin_top = _avatar_preview_defaults.get("margin_top", 0)
	avatar_preview.preview_margin_bottom = _avatar_preview_defaults.get("margin_bottom", 0)
	avatar_preview.preview_margin_left = _avatar_preview_defaults.get("margin_left", 0)
	avatar_preview.preview_margin_right = _avatar_preview_defaults.get("margin_right", 0)
	avatar_preview.snap_top_to_viewport = _avatar_preview_defaults.get("snap_top", false)
	avatar_preview.top_node_margin = _avatar_preview_defaults.get("top_node", null)
	avatar_preview.bottom_node_margin = _avatar_preview_defaults.get("bottom_node", null)
	avatar_preview.anchors_preset = _avatar_preview_defaults.get("anchors_preset", 0)
	avatar_preview.size_flags_horizontal = _avatar_preview_defaults.get("size_flags_h", 0)
	avatar_preview.size_flags_vertical = _avatar_preview_defaults.get("size_flags_v", 0)


func _show_avatar_preview():
	avatar_loading.hide()
	avatar_preview.show()
	avatar_preview.avatar.emote_controller.async_play_emote("wave")


func _show_avatar_loading():
	avatar_preview.hide()
	avatar_loading.reparent(avatar_preview.get_parent())
	avatar_loading.anchors_preset = Control.PRESET_FULL_RECT
	avatar_loading.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	avatar_loading.size_flags_vertical = Control.SIZE_EXPAND_FILL
	avatar_loading.add_theme_constant_override("margin_top", avatar_preview.preview_margin_top)
	avatar_loading.add_theme_constant_override(
		"margin_bottom", avatar_preview.preview_margin_bottom
	)
	avatar_loading.add_theme_constant_override("margin_left", avatar_preview.preview_margin_left)
	avatar_loading.add_theme_constant_override("margin_right", avatar_preview.preview_margin_right)
	avatar_loading.show()


func _on_avatar_preview_loaded():
	avatar_loading.hide()
	avatar_preview.show()


# gdlint:ignore = async-function-name
func _on_button_jump_in_pressed():
	Global.metrics.track_click_button("lets_go", current_screen_name, "")
	await async_close_sign_in()


func _on_avatar_preview_gui_input(event: InputEvent) -> void:
	if event is InputEventScreenTouch:
		if event.pressed:
			if not avatar_preview.avatar.emote_controller.is_playing():
				if dcl_line_edit.line_edit.text.contains("dancer"):
					avatar_preview.avatar.emote_controller.async_play_emote("dance")
				else:
					avatar_preview.avatar.emote_controller.async_play_emote("wave")


func _on_deep_link_received():
	if ready_for_redirect_by_deep_link and _deeplink_has_explorer_destination():
		_async_redirect_by_deep_link.call_deferred()


## Whether a live deeplink has somewhere for the explorer to go. Mirrors what
## DeepLinkRouter.route() would emit, so the lobby steps aside for exactly those links.
##
## Wider than _should_go_to_explorer_from_deeplink(), which only answers the cold-start
## teleport question; narrower than "any deeplink", which is what this used to be. A link with
## params but no destination — a campaign token — must NOT redirect: it would boot the
## explorer past avatar creation and the FTUE the campaign exists to personalize.
func _deeplink_has_explorer_destination() -> bool:
	if _should_go_to_explorer_from_deeplink():
		return true
	# Matches on the section for the same reason DeepLinkRouter.route() does: the website
	# serves /jump/events and /jump/places, which never equalled the bare paths this used
	# to compare against, so a shared event link never got the lobby out of the way.
	var section: String = Global.deep_link_obj.section
	if section == "events" or section == "places":
		return true
	if section == "jump" or section == "open":
		return Global.deep_link_obj.params.is_empty()
	# Not matching an empty section on purpose: the parser returns that for every link it
	# rejects (bad URL, unknown host, unknown scheme), so accepting it would redirect on garbage.
	return false


func _on_dcl_line_edit_dcl_line_edit_changed() -> void:
	button_lets_go.disabled = dcl_line_edit.error
	if dcl_line_edit.error:
		if not avatar_preview.avatar.emote_controller.is_playing() or _playing != "shrug":
			avatar_preview.avatar.emote_controller.async_play_emote("shrug")
			_playing = "shrug"
	else:
		if (
			!button_lets_go.disabled and not avatar_preview.avatar.emote_controller.is_playing()
			or _playing != "fistpump"
		):
			avatar_preview.avatar.emote_controller.async_play_emote("fistpump")
			_playing = "fistpump"


func _on_ftue_ftue_completed() -> void:
	if is_inside_tree():
		async_close_sign_in()


func _on_ftue_jump_in(parcel_position: Vector2i, realm_str: String) -> void:
	Global.async_teleport_to(parcel_position, realm_str)


func _on_ftue_jump_in_world(realm_str: String) -> void:
	Global.async_join_world(realm_str)


## Runs the Android device-support check (#2936 / #2935) before the update-version gate — not to
## show either modal here (both only ever show from discover.gd, once Discover is open), but
## because an end-of-support (excluded) device must never even check for an update, let alone see
## the modal for one it can't install anyway. The resolved status is cached by
## DeviceSupportCoordinator (static) for the rest of the app to read synchronously afterward —
## review_prompt_coordinator.gd's blocking rail, and discover.gd's own modal trigger. Returns the
## version-gate decision ("hard"/"soft"/"proceed") so the caller can still bail out on "hard"
## exactly as before.
func _async_run_device_support_and_version_gate() -> String:
	var status: DeviceSupportCoordinator.Status = await DeviceSupportCoordinator.async_check()
	if status == DeviceSupportCoordinator.Status.END_OF_SUPPORT:
		# Stamped once, the first time this device is ever found excluded — anchors discover.gd's
		# day-based re-show schedule. Never changes afterwards.
		var config: ConfigData = Global.get_config()
		if config.end_of_device_support_first_detected_unix == 0:
			config.end_of_device_support_first_detected_unix = int(Time.get_unix_time_from_system())
			config.save_to_settings_file()
		return "proceed"
	return await _async_run_version_gate()


func _async_run_version_gate() -> String:
	var gate: Node = preload("res://src/version_gate.gd").new()
	add_child(gate)
	var result: String = await gate.async_check()
	if result == "hard":
		gate.show_overlay(false)
	elif result == "soft":
		gate.show_overlay(true)
	return result
