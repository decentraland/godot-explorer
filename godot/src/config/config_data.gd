class_name ConfigData
extends DclConfig

signal param_changed(param: ConfigParams)

enum FpsLimitMode {
	VSYNC = 0,
	NO_LIMIT = 1,
	FPS_18 = 2,  # Very Low profile
	FPS_30 = 3,
	FPS_60 = 4,
	FPS_120 = 5,
}

enum ConfigParams {
	CONTENT_DIRECTORY,
	WINDOW_MODE,
	UI_ZOOM,
	RESOLUTION_3D_SCALE,
	PROCESS_TICK_QUOTA_MS,
	SHOW_FPS,
	LIMIT_FPS,
	SKY_BOX,
	SESSION_ACCOUNT,
	GUEST_PROFILE,
	AUDIO_GENERAL_VOLUME,
	SHADOW_QUALITY,
	BLOOM_QUALITY,
	ANTI_ALIASING,
	GRAPHIC_PROFILE,
	DYNAMIC_SKYBOX,
	SKYBOX_TIME,
	DYNAMIC_GRAPHICS_ENABLED,
	AVATAR_IMPOSTORS_ENABLED,
	LOCALE,
	VIEW_DISTANCE,
	PARTICLE_QUALITY,
}

# Graphics profile index for Custom (manual settings)
const PROFILE_CUSTOM: int = 4

var local_content_dir: String = OS.get_user_data_dir() + "/content":
	set(value):
		if DirAccess.dir_exists_absolute(value):
			local_content_dir = value
			param_changed.emit(ConfigParams.CONTENT_DIRECTORY)

# 0=512mb 1=1gb 2=2gb
var max_cache_size: int = 1:
	set(value):
		max_cache_size = value

# UI language. Empty string means "follow the device locale" (the first-launch default).
# Otherwise one of LocaleSettings.SUPPORTED_LOCALES, e.g. "en", "es", "pt_BR".
var locale: String = "":
	set(value):
		locale = value
		param_changed.emit(ConfigParams.LOCALE)

# 0: Windowed, 1: Borderless, 2: Full Screen
var window_mode: int = 0:
	set(value):
		window_mode = value
		param_changed.emit(ConfigParams.WINDOW_MODE)

var ui_zoom: float = -1.0:
	set(value):
		ui_zoom = value
		param_changed.emit(ConfigParams.UI_ZOOM)

var resolution_3d_scale: float = 1.0:
	set(value):
		resolution_3d_scale = value
		param_changed.emit(ConfigParams.RESOLUTION_3D_SCALE)

var process_tick_quota_ms: int = 10:
	set(value):
		process_tick_quota_ms = value
		param_changed.emit(ConfigParams.PROCESS_TICK_QUOTA_MS)

var show_fps: bool = true:
	set(value):
		show_fps = value
		param_changed.emit(ConfigParams.SHOW_FPS)

var dynamic_skybox: bool = true:
	set(value):
		dynamic_skybox = value
		param_changed.emit(ConfigParams.DYNAMIC_SKYBOX)

var skybox_time: int = 43200:
	set(value):
		skybox_time = value
		param_changed.emit(ConfigParams.SKYBOX_TIME)

var submit_message_closes_chat: bool = false:
	set(value):
		submit_message_closes_chat = value

# Own nametag is hidden by default (#2938); the Settings toggle flips this.
var show_own_nametag: bool = false:
	set(value):
		show_own_nametag = value

# See FpsLimitMode enum for available options (0=VSYNC, 1=NO_LIMIT, 2=18fps, 3=30fps, 4=60fps, 5=120fps)
var limit_fps: int = FpsLimitMode.FPS_30:
	set(value):
		limit_fps = value
		param_changed.emit(ConfigParams.LIMIT_FPS)

# 0- performance, 1- balanced, 2- high quality
var skybox: int = 0:
	set(value):
		skybox = value
		param_changed.emit(ConfigParams.SKY_BOX)

# 0- no shadow, 1- low res shadow, 2- high res shadow
var shadow_quality: int = 0:
	set(value):
		shadow_quality = value
		param_changed.emit(ConfigParams.SHADOW_QUALITY)

# 0: Off, 1: Low, 2: High
var bloom_quality: int = 0:
	set(value):
		bloom_quality = value
		param_changed.emit(ConfigParams.BLOOM_QUALITY)

# 0: Very Low, 1: Low, 2: Medium, 3: High, 4: Custom
var graphic_profile: int = 3:
	set(value):
		graphic_profile = value
		param_changed.emit(ConfigParams.GRAPHIC_PROFILE)

# 0: Off, 1: x2, 2: x4, 3: x8
var anti_aliasing: int = 0:
	set(value):
		anti_aliasing = value
		param_changed.emit(ConfigParams.ANTI_ALIASING)

# First launch benchmark completed (for autodetection)
var first_launch_completed: bool = false

# Benchmark results (for debugging/analytics)
var benchmark_gpu_score: float = -1.0  # Render time in ms (-1 = not run)
var benchmark_ram_gb: float = -1.0  # System RAM in GB (-1 = not detected)

# Dynamic graphics profile adjustment enabled
var dynamic_graphics_enabled: bool = true:
	set(value):
		dynamic_graphics_enabled = value
		param_changed.emit(ConfigParams.DYNAMIC_GRAPHICS_ENABLED)

# Avatar impostors enabled — when false, forces all avatars to FULL LOD
# (no impostor demotion). Used by the benchmark to A/B impostors ON vs OFF.
var avatar_impostors_enabled: bool = true:
	set(value):
		avatar_impostors_enabled = value
		param_changed.emit(ConfigParams.AVATAR_IMPOSTORS_ENABLED)

var view_distance: float = 300.0:
	set(value):
		view_distance = value
		param_changed.emit(ConfigParams.VIEW_DISTANCE)

# 0: Off, 1: Low, 2: Medium, 3: High
var particle_quality: int = 3:
	set(value):
		particle_quality = value
		param_changed.emit(ConfigParams.PARTICLE_QUALITY)

var last_realm_joined: String = "":
	set(value):
		last_realm_joined = value

var last_parcel_position: Vector2i = Vector2i(72, -10):
	set(value):
		last_parcel_position = value

var terms_and_conditions_version: int = 0

# Guest upgrade nudge cadence (issue #2372). Time-based, relative to the previous appearance (see
# UpgradeNudgeCoordinator): Modal 1 fires a fixed offset after upgrade_modal_first_seen_unix (the
# install anchor, stamped once and never changed); Modals 2 and 3 fire a fixed offset after
# upgrade_modal_last_shown_unix (when the previous modal actually showed — so it gates 2 and 3, not
# just a record). upgrade_modal_shown_count enforces the max of 3.
var upgrade_modal_shown_count: int = 0
var upgrade_modal_last_shown_unix: int = 0
var upgrade_modal_first_seen_unix: int = 0

# In-app review prompt cadence (issue #2739). review_session_count counts app foreground
# sessions (one per launch, the same session definition analytics uses); the prompt only becomes
# eligible at 5. review_shots_fired is the lifetime hard cap (3, then the module is inert
# forever) and review_last_shot_unix is the floor the 2nd and 3rd shots wait behind. See
# ReviewPromptCoordinator.
var review_session_count: int = 0
var review_shots_fired: int = 0
var review_last_shot_unix: int = 0

# 7-day login streak cadence (issue #3018), keyed by lowercased wallet address — "1 completed
# streak per account", not per device (see streak_state_for_current_wallet()). Each entry:
# progress_day is the furthest day credited in the current cycle (0..7); last_credit_day_unix is
# the local-midnight-truncated timestamp of the last credited day, used to detect same-day/
# consecutive-day/missed-day gaps on the next jump-in. d3_claimed/d7_claimed are per-reward
# entitlements that survive a later progress reset (see StreakManager). pending_modal queues which
# modal Discover should show on its next landing, set by the credit step and consumed once.
# current_reminder_shown_day is the day number the "come finish today's mission" reminder was last
# shown for (Figma "D2-Streak" vs "D2-Streak-Completed" — the pending day's own reminder, distinct
# from the post-credit celebration), so it fires once per pending day rather than on every
# Discover landing. See StreakManager.
var streak_by_wallet: Dictionary = {}

# Unix timestamp (seconds) of the last OS notification-permission prompt. Throttles
# re-prompts (see NotificationsManager.PERMISSION_PROMPT_COOLDOWN_SEC): a denied
# request — which on Android returns immediately without a dialog — isn't re-attempted
# (nor logged as a spurious reject) on every entry-flow button tap.
var notif_permission_last_prompt_unix: int = 0

# Lowercased wallet address that accepted the IAP terms, or "" if none. Scoped
# per-wallet (not a plain bool) so one account's legal consent never carries
# over to a different account signing in on the same device. See
# IapManager.are_terms_accepted / accept_terms.
var iap_terms_accepted_wallet: String = ""

# Snapshot of owned item counts for the "NEW" tag (#2300), kept entirely local — no
# endpoint timestamps. Shape: { category: { wallet_lower: { item_urn: count } } } with
# category in {"wearable","emote"}. An item is tagged NEW when its current owned count
# exceeds this snapshot (a new urn, or one extra copy). Seeded on the first backpack load
# for a wallet and advanced on every load (see Backpack.newtag_evaluate).
var backpack_owned_counts: Dictionary = {}

# Unix timestamp until which the soft version-upgrade overlay is snoozed
# (set when the user presses "Later"; ignored for required-minimum blocks).
var version_gate_snooze_until: int = 0

var install_referrer_sent: bool = false

# Ad/referrer campaign token (#2670), from the `?c=` deeplink param or Android install
# attribution. Resolved against the mobile-bff campaign map by Campaigns.
var campaign_token: String = ""

# Capture time, not click time: the Play referrer survives 90 days and a reinstall re-stamps
# it as fresh, so the freshness bound is weaker than it looks. A retired campaign is stopped
# server-side instead — its row is gone, so the token resolves to nothing.
var campaign_token_captured_at: int = 0

# One campaign per install: set once a launch has acted on the token.
var campaign_consumed: bool = false

# QA: mint a brand-new guest wallet on next launch, the only way back to the FTUE on a device
# whose native anchor survives reinstall. Set by `rotate-guest=true`; see
# Global._capture_debug_guest_rotate.
var debug_rotate_guest_anchor: bool = false

# One-shot flag for the Firebase `first_move_in_world` event (set once the user's first real
# horizontal movement has been detected post-loading_finished, persisted across sessions).
var first_move_in_world_sent: bool = false

# One-shot flag for the Firebase `first_social_action` event. Per install, not per wallet: a guest
# who later signs in to another account must not count as a second conversion.
var first_social_action_sent: bool = false

# Next-day return (`d1_retained`, #3631), per install. In [config] because that is the section
# the 2.0 client imports. The first open is stamped once and never re-derived; `d1_ineligible`
# means this install can never fire (it predates the feature, or its first return came on D+2 or
# later). `d1_retained_pending` holds a fired event until Segment accepts it.
var d1_first_open_local_date: String = ""
var d1_first_open_utc_offset_minutes: int = 0
var d1_first_open_at: String = ""
var d1_retained_sent: bool = false
var d1_ineligible: bool = false
var d1_retained_pending: String = ""
# The same moment sent to Tenjin and Firebase (#3633), each once.
var d1_retained_tenjin_sent: bool = false
var d1_retained_firebase_sent: bool = false

# Whether settings.cfg had any content when this process started: an install without it is new.
var settings_existed_at_load: bool = false

var local_assets_cache_version: int = 0

var local_notifications_version: int = 0

var day1_notification_scheduled: bool = false

var low_spec_warning_shown: bool = false

# End-of-support modal cadence (#2936): re-shows on a day-based schedule relative to the first
# session it was ever detected on — first session, then day 5, day 10, day 30, then every 30
# days after that while the device remains excluded (see
# DeviceSupportCoordinator.is_end_of_support_modal_due). The anchor is stamped once in lobby.gd
# the first time the server reports this device excluded, and never changes afterwards.
# shown_count indexes which schedule tier is next; 0 means never shown.
var end_of_device_support_first_detected_unix: int = 0
var end_of_device_support_modal_shown_count: int = 0

# Below-minspec modal (#2935) shows at most once, ever — unlike end-of-support, it never repeats.
var below_minspec_modal_shown: bool = false

# Which controls the first-entry overlay has already labelled (ControlsFtueOverlay ids).
var controls_ftue_shown: PackedStringArray = []

# Guided tutorial (#2767): offered once per install; completed when the last step was reached.
var ftue_tutorial_offered: bool = false
var ftue_tutorial_completed: bool = false
# Lower-cased wallet of the account created on this install, the tutorial's "new player".
var ftue_new_player_wallet: String = ""
# Lower-cased wallet of a guest owed the tutorial reward card once they add an email.
var ftue_tutorial_reward_pending_wallet: String = ""

# Discover's "Last visited", per wallet so accounts sharing a device don't see each other's
# places (#2631). Shape: { wallet_lower: [ { position, realm } ] }, newest first.
var last_places_by_wallet: Dictionary = {}

var search_history: Array[String] = []:
	set(value):
		search_history = value

var session_account: Dictionary = {}:
	set(value):
		session_account = value
		param_changed.emit(ConfigParams.SESSION_ACCOUNT)

var guest_profile: Dictionary = {}:
	set(value):
		guest_profile = value
		param_changed.emit(ConfigParams.GUEST_PROFILE)

# When true, session data (account/guest_profile) is not persisted to disk.
# Used for guest/preview sessions to avoid overwriting saved wallet sessions.
var session_is_ephemeral: bool = false

var audio_general_volume: float = 100.0:
	set(value):
		audio_general_volume = value
		param_changed.emit(ConfigParams.AUDIO_GENERAL_VOLUME)

var audio_scene_volume: float = 100.0:
	set(value):
		audio_scene_volume = value

var audio_voice_chat_volume: float = 100.0:
	set(value):
		audio_voice_chat_volume = value

var audio_ui_volume: float = 100.0:
	set(value):
		audio_ui_volume = value

var audio_music_volume: float = 100.0:
	set(value):
		audio_music_volume = value

var audio_avatar_and_emotes_volume: float = 100.0:
	set(value):
		audio_avatar_and_emotes_volume = value

var audio_mic_amplification: float = 100.0:
	set(value):
		audio_mic_amplification = value

var analytics_user_id: String = "":
	set(value):
		analytics_user_id = value

# Pre-#2631 device-wide list: handed to the first wallet that uses Last visited, then dropped.
var _legacy_last_places: Array = []


## Removes earlier visits to the same parcel of Genesis City (whichever DAO realm url reached it)
## or to the same world (however its name was spelled).
func fix_last_places_duplicates(place_dict: Dictionary, _last_places: Array):
	var realm: String = place_dict.get("realm", "")
	var position = place_dict.get("position")
	var is_genesis := Realm.is_genesis_city(realm)
	var to_remove: Array = []
	for place in _last_places:
		var place_realm: String = place.get("realm", "")
		if Realm.is_genesis_city(place_realm) != is_genesis:
			continue
		if is_genesis:
			if place.get("position") == position:
				to_remove.push_back(place)
		elif Realm.normalize_realm_url(place_realm) == Realm.normalize_realm_url(realm):
			to_remove.push_back(place)

	for place in to_remove:
		_last_places.erase(place)


## Drops visits Discover resolved to a place already listed by a newer visit (another parcel of
## the same scene), so one place never holds two "Last visited" slots.
func remove_last_places(places: Array) -> void:
	var last_places := _last_places_for_current_wallet()
	for place in places:
		last_places.erase(place)
	save_to_settings_file()


## The current wallet's "Last visited" places, newest first.
func get_last_places() -> Array[Dictionary]:
	var places: Array[Dictionary] = []
	places.assign(_last_places_for_current_wallet())
	return places


func _last_places_for_current_wallet() -> Array:
	var wallet := ""
	if Global.player_identity != null:
		wallet = Global.player_identity.get_address_str().to_lower()
	if not last_places_by_wallet.has(wallet):
		last_places_by_wallet[wallet] = _legacy_last_places
		_legacy_last_places = []
	return last_places_by_wallet[wallet]


## The current wallet's streak sub-dict (keys: progress_day, last_credit_day_unix, d3_claimed,
## d7_claimed, pending_modal, current_reminder_shown_day), created empty on first touch. Mutating
## the returned Dictionary mutates streak_by_wallet directly — it's the same reference, not a copy
## — so callers just need save_to_settings_file() after, same as any other field.
func streak_state_for_current_wallet() -> Dictionary:
	var wallet := ""
	if Global.player_identity != null:
		wallet = Global.player_identity.get_address_str().to_lower()
	if not streak_by_wallet.has(wallet):
		streak_by_wallet[wallet] = {
			"progress_day": 0,
			"last_credit_day_unix": 0,
			"d3_claimed": false,
			"d7_claimed": false,
			"pending_modal": "",
			"current_reminder_shown_day": 0,
		}
	return streak_by_wallet[wallet]


## DEBUG ONLY — wipes the current wallet's streak entry entirely, as if that account had never
## played (see StreakManager.debug_reset_streak).
func reset_streak_for_current_wallet() -> void:
	var wallet := ""
	if Global.player_identity != null:
		wallet = Global.player_identity.get_address_str().to_lower()
	streak_by_wallet.erase(wallet)


func add_place_to_last_places(position: Vector2i, realm: String) -> void:
	# No realm (a /goto or scene-driven teleport) means the current one; "" used to be dropped (#2631).
	if realm == "" and Global.realm != null:
		realm = Global.realm.get_realm_string()
	if realm == "":
		return
	if Realm.is_local_preview(realm):
		return
	var place_dict = {
		"position": position,
		"realm": realm,
	}
	var last_places := _last_places_for_current_wallet()
	fix_last_places_duplicates(place_dict, last_places)

	last_places.push_front(place_dict)

	if last_places.size() >= 10:
		last_places.pop_back()


## Adds search history,
## if already exists returns false,
## if not returns true.
func add_search_history(keyword: String) -> bool:
	if keyword.length() < 3:
		return false
	keyword = keyword.to_lower()
	if search_history.has(keyword):
		return false
	search_history.push_front(keyword)
	if search_history.size() >= 10:
		search_history.pop_back()
	return true


func load_from_default():
	self.process_tick_quota_ms = 10
	self.limit_fps = FpsLimitMode.FPS_30

	self.skybox = 0  # basic

	self.shadow_quality = 0  # disabled
	self.bloom_quality = 0  # off
	self.anti_aliasing = 0  # off
	self.graphic_profile = 3  # High (HardwareBenchmark may downgrade on first launch)
	self.first_launch_completed = false
	self.benchmark_gpu_score = -1.0
	self.benchmark_ram_gb = -1.0
	self.dynamic_graphics_enabled = true

	self.local_content_dir = OS.get_user_data_dir() + "/content"
	self.max_cache_size = 1

	self.locale = ""

	self.show_fps = true

	self.dynamic_skybox = true
	self.skybox_time = 43200
	self.submit_message_closes_chat = false
	self.show_own_nametag = false

	self.window_mode = 0

	self.session_account = {}
	self.guest_profile = {}

	self.last_realm_joined = "https://sdk-team-cdn.decentraland.org/ipfs/goerli-plaza-main-latest"
	self.last_parcel_position = Vector2i(72, -10)

	self.analytics_user_id = DclConfig.generate_uuid_v4()


static func _get_profile_suffix() -> String:
	var saved_profile: String = Global.cli.saved_profile
	if saved_profile.is_empty():
		saved_profile = Global.deep_link_obj.saved_profile
	if saved_profile.is_empty():
		return ""
	return "_" + saved_profile


func load_from_settings_file():
	var data_default := ConfigData.new()
	data_default.load_from_default()
	self.settings_existed_at_load = not settings_file.get_sections().is_empty()

	self.process_tick_quota_ms = settings_file.get_value(
		"config", "process_tick_quota_ms", data_default.process_tick_quota_ms
	)

	self.limit_fps = settings_file.get_value("config", "limit_fps", data_default.limit_fps)
	self.skybox = settings_file.get_value("config", "skybox", data_default.skybox)
	self.shadow_quality = settings_file.get_value(
		"config", "shadow_quality", data_default.shadow_quality
	)
	self.bloom_quality = settings_file.get_value(
		"config", "bloom_quality", data_default.bloom_quality
	)
	self.anti_aliasing = settings_file.get_value(
		"config", "anti_aliasing", data_default.anti_aliasing
	)
	self.graphic_profile = settings_file.get_value(
		"config", "graphic_profile", data_default.graphic_profile
	)
	self.first_launch_completed = settings_file.get_value(
		"config", "first_launch_completed", data_default.first_launch_completed
	)
	self.benchmark_gpu_score = settings_file.get_value(
		"config", "benchmark_gpu_score", data_default.benchmark_gpu_score
	)
	self.benchmark_ram_gb = settings_file.get_value(
		"config", "benchmark_ram_gb", data_default.benchmark_ram_gb
	)
	self.dynamic_graphics_enabled = settings_file.get_value(
		"config", "dynamic_graphics_enabled", data_default.dynamic_graphics_enabled
	)
	self.local_content_dir = settings_file.get_value(
		"config", "local_content_dir", data_default.local_content_dir
	)

	self.max_cache_size = settings_file.get_value(
		"config", "max_cache_size", data_default.max_cache_size
	)
	self.locale = settings_file.get_value("config", "locale", data_default.locale)
	self.show_fps = settings_file.get_value("config", "show_fps", data_default.show_fps)

	self.dynamic_skybox = settings_file.get_value(
		"config", "dynamic_skybox", data_default.dynamic_skybox
	)
	self.skybox_time = settings_file.get_value("config", "skybox_time", data_default.skybox_time)
	self.submit_message_closes_chat = settings_file.get_value(
		"config", "submit_message_closes_chat", data_default.submit_message_closes_chat
	)
	self.show_own_nametag = settings_file.get_value(
		"config", "show_own_nametag", data_default.show_own_nametag
	)
	self.window_mode = settings_file.get_value("config", "window_mode", data_default.window_mode)
	self.ui_zoom = settings_file.get_value("config", "ui_zoom", data_default.ui_zoom)
	self.resolution_3d_scale = settings_file.get_value(
		"config", "resolution_3d_scale", data_default.resolution_3d_scale
	)
	self.view_distance = settings_file.get_value(
		"config", "view_distance", data_default.view_distance
	)
	self.particle_quality = settings_file.get_value(
		"config", "particle_quality", data_default.particle_quality
	)

	self.audio_general_volume = settings_file.get_value(
		"config", "audio_general_volume", data_default.audio_general_volume
	)

	self.audio_scene_volume = settings_file.get_value(
		"config", "audio_scene_volume", data_default.audio_scene_volume
	)

	self.audio_voice_chat_volume = settings_file.get_value(
		"config", "audio_voice_chat_volume", data_default.audio_voice_chat_volume
	)

	self.audio_ui_volume = settings_file.get_value(
		"config", "audio_ui_volume", data_default.audio_ui_volume
	)

	self.audio_music_volume = settings_file.get_value(
		"config", "audio_music_volume", data_default.audio_music_volume
	)

	self.audio_avatar_and_emotes_volume = settings_file.get_value(
		"config", "audio_avatar_and_emotes_volume", data_default.audio_avatar_and_emotes_volume
	)

	self.audio_mic_amplification = settings_file.get_value(
		"config", "audio_mic_amplification", data_default.audio_mic_amplification
	)

	var profile_suffix := _get_profile_suffix()
	self.session_account = settings_file.get_value(
		"session", "account" + profile_suffix, data_default.session_account
	)

	self.guest_profile = settings_file.get_value(
		"session", "guest_profile" + profile_suffix, data_default.guest_profile
	)

	self.last_parcel_position = settings_file.get_value(
		"user", "last_parcel_position", data_default.last_parcel_position
	)

	self.last_realm_joined = settings_file.get_value(
		"user", "last_realm_joined", data_default.last_realm_joined
	)

	self.analytics_user_id = settings_file.get_value(
		"analytics", "user_id", DclConfig.generate_uuid_v4()
	)

	self.last_places_by_wallet = settings_file.get_value(
		"user", "last_places_by_wallet", data_default.last_places_by_wallet
	)
	self._legacy_last_places = settings_file.get_value("user", "last_places", [])

	self.search_history = settings_file.get_value(
		"user", "search_history", data_default.search_history
	)

	self.terms_and_conditions_version = settings_file.get_value(
		"user", "terms_and_conditions_version", data_default.terms_and_conditions_version
	)

	self.upgrade_modal_shown_count = settings_file.get_value(
		"user", "upgrade_modal_shown_count", data_default.upgrade_modal_shown_count
	)

	self.upgrade_modal_last_shown_unix = settings_file.get_value(
		"user", "upgrade_modal_last_shown_unix", data_default.upgrade_modal_last_shown_unix
	)

	self.upgrade_modal_first_seen_unix = settings_file.get_value(
		"user", "upgrade_modal_first_seen_unix", data_default.upgrade_modal_first_seen_unix
	)

	self.review_session_count = settings_file.get_value(
		"user", "review_session_count", data_default.review_session_count
	)

	self.review_shots_fired = settings_file.get_value(
		"user", "review_shots_fired", data_default.review_shots_fired
	)

	self.review_last_shot_unix = settings_file.get_value(
		"user", "review_last_shot_unix", data_default.review_last_shot_unix
	)

	self.streak_by_wallet = settings_file.get_value(
		"user", "streak_by_wallet", data_default.streak_by_wallet
	)

	self.notif_permission_last_prompt_unix = settings_file.get_value(
		"user", "notif_permission_last_prompt_unix", data_default.notif_permission_last_prompt_unix
	)

	self.iap_terms_accepted_wallet = settings_file.get_value(
		"user", "iap_terms_accepted_wallet", data_default.iap_terms_accepted_wallet
	)

	self.backpack_owned_counts = settings_file.get_value(
		"user", "backpack_owned_counts", data_default.backpack_owned_counts
	)

	self.version_gate_snooze_until = settings_file.get_value(
		"user", "version_gate_snooze_until", data_default.version_gate_snooze_until
	)

	self.install_referrer_sent = settings_file.get_value(
		"user", "install_referrer_sent", data_default.install_referrer_sent
	)

	self.campaign_token = settings_file.get_value(
		"user", "campaign_token", data_default.campaign_token
	)

	self.campaign_token_captured_at = settings_file.get_value(
		"user", "campaign_token_captured_at", data_default.campaign_token_captured_at
	)

	self.campaign_consumed = settings_file.get_value(
		"user", "campaign_consumed", data_default.campaign_consumed
	)

	self.debug_rotate_guest_anchor = settings_file.get_value(
		"user", "debug_rotate_guest_anchor", data_default.debug_rotate_guest_anchor
	)

	self.first_move_in_world_sent = settings_file.get_value(
		"user", "first_move_in_world_sent", data_default.first_move_in_world_sent
	)
	self.first_social_action_sent = settings_file.get_value(
		"user", "first_social_action_sent", data_default.first_social_action_sent
	)

	self.d1_first_open_local_date = settings_file.get_value(
		"config", "d1_first_open_local_date", data_default.d1_first_open_local_date
	)
	self.d1_first_open_utc_offset_minutes = settings_file.get_value(
		"config", "d1_first_open_utc_offset_minutes", data_default.d1_first_open_utc_offset_minutes
	)
	self.d1_first_open_at = settings_file.get_value(
		"config", "d1_first_open_at", data_default.d1_first_open_at
	)
	self.d1_retained_sent = settings_file.get_value(
		"config", "d1_retained_sent", data_default.d1_retained_sent
	)
	self.d1_ineligible = settings_file.get_value(
		"config", "d1_ineligible", data_default.d1_ineligible
	)
	self.d1_retained_pending = settings_file.get_value(
		"config", "d1_retained_pending", data_default.d1_retained_pending
	)
	self.d1_retained_tenjin_sent = settings_file.get_value(
		"config", "d1_retained_tenjin_sent", data_default.d1_retained_tenjin_sent
	)
	self.d1_retained_firebase_sent = settings_file.get_value(
		"config", "d1_retained_firebase_sent", data_default.d1_retained_firebase_sent
	)

	self.local_assets_cache_version = settings_file.get_value(
		"user", "local_assets_cache_version", data_default.local_assets_cache_version
	)

	self.local_notifications_version = settings_file.get_value(
		"user", "local_notifications_version", data_default.local_notifications_version
	)

	self.day1_notification_scheduled = settings_file.get_value(
		"config", "day1_notification_scheduled", data_default.day1_notification_scheduled
	)

	self.low_spec_warning_shown = settings_file.get_value(
		"config", "low_spec_warning_shown", data_default.low_spec_warning_shown
	)

	self.end_of_device_support_first_detected_unix = settings_file.get_value(
		"config",
		"end_of_device_support_first_detected_unix",
		data_default.end_of_device_support_first_detected_unix
	)
	self.end_of_device_support_modal_shown_count = settings_file.get_value(
		"config",
		"end_of_device_support_modal_shown_count",
		data_default.end_of_device_support_modal_shown_count
	)
	self.below_minspec_modal_shown = settings_file.get_value(
		"config", "below_minspec_modal_shown", data_default.below_minspec_modal_shown
	)
	self.controls_ftue_shown = settings_file.get_value(
		"config", "controls_ftue_shown", data_default.controls_ftue_shown
	)

	self.ftue_tutorial_offered = settings_file.get_value(
		"config", "ftue_tutorial_offered", data_default.ftue_tutorial_offered
	)

	self.ftue_tutorial_completed = settings_file.get_value(
		"config", "ftue_tutorial_completed", data_default.ftue_tutorial_completed
	)

	self.ftue_new_player_wallet = settings_file.get_value(
		"config", "ftue_new_player_wallet", data_default.ftue_new_player_wallet
	)

	self.ftue_tutorial_reward_pending_wallet = settings_file.get_value(
		"config",
		"ftue_tutorial_reward_pending_wallet",
		data_default.ftue_tutorial_reward_pending_wallet
	)


func save_to_settings_file():
	if Global.testing_scene_mode:
		return

	var new_settings_file: ConfigFile = ConfigFile.new()
	new_settings_file.set_value("config", "process_tick_quota_ms", self.process_tick_quota_ms)
	new_settings_file.set_value("config", "limit_fps", self.limit_fps)
	new_settings_file.set_value("config", "skybox", self.skybox)
	new_settings_file.set_value("config", "shadow_quality", self.shadow_quality)
	new_settings_file.set_value("config", "bloom_quality", self.bloom_quality)
	new_settings_file.set_value("config", "anti_aliasing", self.anti_aliasing)
	new_settings_file.set_value("config", "graphic_profile", self.graphic_profile)
	new_settings_file.set_value("config", "first_launch_completed", self.first_launch_completed)
	new_settings_file.set_value("config", "benchmark_gpu_score", self.benchmark_gpu_score)
	new_settings_file.set_value("config", "benchmark_ram_gb", self.benchmark_ram_gb)
	new_settings_file.set_value("config", "dynamic_graphics_enabled", self.dynamic_graphics_enabled)
	new_settings_file.set_value("config", "local_content_dir", self.local_content_dir)
	new_settings_file.set_value("config", "max_cache_size", self.max_cache_size)
	new_settings_file.set_value("config", "locale", self.locale)
	new_settings_file.set_value("config", "show_fps", self.show_fps)
	new_settings_file.set_value("config", "dynamic_skybox", self.dynamic_skybox)
	new_settings_file.set_value("config", "skybox_time", self.skybox_time)
	new_settings_file.set_value(
		"config", "submit_message_closes_chat", self.submit_message_closes_chat
	)
	new_settings_file.set_value("config", "show_own_nametag", self.show_own_nametag)
	new_settings_file.set_value("config", "window_mode", self.window_mode)
	new_settings_file.set_value("config", "ui_zoom", self.ui_zoom)
	new_settings_file.set_value("config", "resolution_3d_scale", self.resolution_3d_scale)
	new_settings_file.set_value("config", "view_distance", self.view_distance)
	new_settings_file.set_value("config", "particle_quality", self.particle_quality)
	new_settings_file.set_value("config", "audio_general_volume", self.audio_general_volume)
	new_settings_file.set_value("config", "audio_scene_volume", self.audio_scene_volume)
	new_settings_file.set_value("config", "audio_ui_volume", self.audio_ui_volume)
	new_settings_file.set_value("config", "audio_music_volume", self.audio_music_volume)
	new_settings_file.set_value("config", "audio_voice_chat_volume", self.audio_voice_chat_volume)
	new_settings_file.set_value(
		"config", "audio_avatar_and_emotes_volume", self.audio_avatar_and_emotes_volume
	)
	new_settings_file.set_value("config", "audio_mic_amplification", self.audio_mic_amplification)
	new_settings_file.set_value("config", "texture_quality", self.get_texture_quality())

	# Preserve all existing session keys (other profile slots)
	if settings_file.has_section("session"):
		for key in settings_file.get_section_keys("session"):
			new_settings_file.set_value("session", key, settings_file.get_value("session", key))

	# When session is ephemeral (--guest-profile / benchmark), preserve existing session data
	# on disk and don't overwrite with the in-memory guest session values.
	if not session_is_ephemeral:
		var profile_suffix := _get_profile_suffix()
		new_settings_file.set_value("session", "account" + profile_suffix, self.session_account)
		new_settings_file.set_value("session", "guest_profile" + profile_suffix, self.guest_profile)
	new_settings_file.set_value("user", "last_parcel_position", self.last_parcel_position)
	new_settings_file.set_value("user", "last_realm_joined", self.last_realm_joined)
	new_settings_file.set_value("user", "last_places_by_wallet", self.last_places_by_wallet)
	if not self._legacy_last_places.is_empty():
		new_settings_file.set_value("user", "last_places", self._legacy_last_places)
	new_settings_file.set_value("user", "search_history", self.search_history)
	new_settings_file.set_value(
		"user", "terms_and_conditions_version", self.terms_and_conditions_version
	)
	new_settings_file.set_value(
		"user", "notif_permission_last_prompt_unix", self.notif_permission_last_prompt_unix
	)
	new_settings_file.set_value("user", "iap_terms_accepted_wallet", self.iap_terms_accepted_wallet)
	new_settings_file.set_value("user", "backpack_owned_counts", self.backpack_owned_counts)
	new_settings_file.set_value("user", "version_gate_snooze_until", self.version_gate_snooze_until)
	new_settings_file.set_value("user", "install_referrer_sent", self.install_referrer_sent)
	new_settings_file.set_value("user", "campaign_token", self.campaign_token)
	new_settings_file.set_value(
		"user", "campaign_token_captured_at", self.campaign_token_captured_at
	)
	new_settings_file.set_value("user", "campaign_consumed", self.campaign_consumed)
	new_settings_file.set_value("user", "debug_rotate_guest_anchor", self.debug_rotate_guest_anchor)
	new_settings_file.set_value("user", "first_move_in_world_sent", self.first_move_in_world_sent)
	new_settings_file.set_value("user", "first_social_action_sent", self.first_social_action_sent)
	new_settings_file.set_value("config", "d1_first_open_local_date", self.d1_first_open_local_date)
	new_settings_file.set_value(
		"config", "d1_first_open_utc_offset_minutes", self.d1_first_open_utc_offset_minutes
	)
	new_settings_file.set_value("config", "d1_first_open_at", self.d1_first_open_at)
	new_settings_file.set_value("config", "d1_retained_sent", self.d1_retained_sent)
	new_settings_file.set_value("config", "d1_ineligible", self.d1_ineligible)
	new_settings_file.set_value("config", "d1_retained_pending", self.d1_retained_pending)
	new_settings_file.set_value("config", "d1_retained_tenjin_sent", self.d1_retained_tenjin_sent)
	new_settings_file.set_value(
		"config", "d1_retained_firebase_sent", self.d1_retained_firebase_sent
	)
	new_settings_file.set_value(
		"user", "local_assets_cache_version", self.local_assets_cache_version
	)
	new_settings_file.set_value(
		"user", "local_notifications_version", self.local_notifications_version
	)
	new_settings_file.set_value(
		"config", "day1_notification_scheduled", self.day1_notification_scheduled
	)
	new_settings_file.set_value("config", "low_spec_warning_shown", self.low_spec_warning_shown)
	new_settings_file.set_value(
		"config",
		"end_of_device_support_first_detected_unix",
		self.end_of_device_support_first_detected_unix
	)
	new_settings_file.set_value(
		"config",
		"end_of_device_support_modal_shown_count",
		self.end_of_device_support_modal_shown_count
	)
	new_settings_file.set_value(
		"config", "below_minspec_modal_shown", self.below_minspec_modal_shown
	)
	new_settings_file.set_value("config", "controls_ftue_shown", self.controls_ftue_shown)
	new_settings_file.set_value("config", "ftue_tutorial_offered", self.ftue_tutorial_offered)
	new_settings_file.set_value("config", "ftue_tutorial_completed", self.ftue_tutorial_completed)
	new_settings_file.set_value("config", "ftue_new_player_wallet", self.ftue_new_player_wallet)
	new_settings_file.set_value(
		"config", "ftue_tutorial_reward_pending_wallet", self.ftue_tutorial_reward_pending_wallet
	)
	new_settings_file.set_value("user", "upgrade_modal_shown_count", self.upgrade_modal_shown_count)
	new_settings_file.set_value(
		"user", "upgrade_modal_last_shown_unix", self.upgrade_modal_last_shown_unix
	)
	new_settings_file.set_value(
		"user", "upgrade_modal_first_seen_unix", self.upgrade_modal_first_seen_unix
	)
	new_settings_file.set_value("user", "review_session_count", self.review_session_count)
	new_settings_file.set_value("user", "review_shots_fired", self.review_shots_fired)
	new_settings_file.set_value("user", "review_last_shot_unix", self.review_last_shot_unix)
	new_settings_file.set_value("user", "streak_by_wallet", self.streak_by_wallet)
	new_settings_file.set_value("analytics", "user_id", self.analytics_user_id)
	new_settings_file.save(DclConfig.get_settings_file_path())
