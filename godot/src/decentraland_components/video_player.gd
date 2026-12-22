extends DclVideoPlayer

## Unified video player that handles multiple backends:
## - LiveKit: Streaming video from livekit-video:// URLs
## - ExoPlayer: Android video playback with GPU acceleration
## - AVPlayer: iOS video playback (future)
## - Noop: Fallback when no backend is available

enum BackendType { LIVEKIT = 0, EXO_PLAYER = 1, AV_PLAYER = 2, NOOP = 3 }

# Video state constants (matching Rust VIDEO_STATE_* constants)
const VIDEO_STATE_NONE = 0
const VIDEO_STATE_LOADING = 1
const VIDEO_STATE_READY = 2
const VIDEO_STATE_PLAYING = 3
const VIDEO_STATE_BUFFERING = 4
const VIDEO_STATE_SEEKING = 5
const VIDEO_STATE_PAUSED = 6
const VIDEO_STATE_ERROR = 7

## Poll LiveKit state
## Note: LiveKit state is primarily managed by Rust when frames arrive
## This function detects buffering/paused when frames stop arriving
const LIVEKIT_BUFFERING_THRESHOLD: float = 2.0  # seconds without frames = buffering
const LIVEKIT_STOPPED_THRESHOLD: float = 10.0  # seconds without frames = stopped/paused

# Debouncing for play/pause to prevent rapid toggle issues
const PLAY_PAUSE_DEBOUNCE_MS: float = 100.0

var current_backend: BackendType = BackendType.NOOP
var exo_player: Node = null  # ExoPlayer child node when using ExoPlayer backend
var av_player: Node = null  # AVPlayer child node when using AVPlayer backend
# Bumped by _backend_dispose(): an init coroutine that resumes with a stale
# generation belongs to a backend that was disposed meanwhile and stops.
var _backend_generation: int = 0
var _source: String = ""
var _is_playing: bool = false
var _is_looping: bool = false

# Volume tracking for efficient updates
var _last_effective_volume: float = -1.0  # -1 means uninitialized

# Play/pause debouncing state
var _last_play_pause_time: float = 0.0
var _pending_play_state: int = -1  # -1=none, 0=pause, 1=play

# Track if we ever received a valid frame (to distinguish garbage from last frame)
var _has_received_frame: bool = false

# Static black placeholder texture shared across all video players
static var _black_placeholder: ImageTexture = null


static func _get_black_placeholder() -> ImageTexture:
	if _black_placeholder == null:
		var img = Image.create(2, 2, false, Image.FORMAT_RGBA8)
		img.fill(Color.BLACK)
		_black_placeholder = ImageTexture.create_from_image(img)
	return _black_placeholder


# Called from Rust DclVideoPlayer::init_backend
func _init_backend_impl(backend_type: int, source: String, playing: bool, looping: bool):
	# Clean up previous backend if any
	_backend_dispose()

	current_backend = backend_type as BackendType
	_source = source
	_is_playing = playing
	_is_looping = looping

	match current_backend:
		BackendType.LIVEKIT:
			_init_livekit_backend()
		BackendType.EXO_PLAYER:
			_async_init_exo_player_backend()
		BackendType.AV_PLAYER:
			_async_init_av_player_backend()
		_:
			_init_noop_backend()


func _init_livekit_backend():
	print("VideoPlayer: Initializing LiveKit backend for ", _source)

	# Set initial state to loading (will be updated to PLAYING when frames arrive)
	video_state = VIDEO_STATE_LOADING

	# LiveKit backend uses AudioStreamGenerator for audio
	# Video frames are pushed directly to texture from Rust
	var audio_stream_generator = AudioStreamGenerator.new()
	audio_stream_generator.mix_rate = 48000.0
	audio_stream_generator.buffer_length = 1.5
	self.set_stream(audio_stream_generator)
	self.play()


func _async_init_exo_player_backend():
	if not Global.is_android():
		push_warning("ExoPlayer backend only available on Android, falling back to Noop")
		current_backend = BackendType.NOOP
		_init_noop_backend()
		return

	print("VideoPlayer: Initializing ExoPlayer backend for ", _source)

	# Set initial state to loading
	video_state = VIDEO_STATE_LOADING

	# Player creation and surface init are heavy native calls: one FrameWorkBudget step each.
	var generation := _backend_generation
	await FrameWorkBudget.async_acquire("ExoPlayer::create", self)
	if generation != _backend_generation:
		return

	# Create ExoPlayer child node
	var exo_player_scene = load("res://src/decentraland_components/exo_player.tscn")
	exo_player = exo_player_scene.instantiate()
	add_child(exo_player)

	# Wait for ExoPlayer to be ready
	await get_tree().process_frame
	if generation != _backend_generation:
		return  # a source change disposed this backend while it was getting ready
	await FrameWorkBudget.async_acquire("ExoPlayer::init_texture", self)
	if generation != _backend_generation:
		return
	var player: Node = exo_player

	# Initialize texture with initial size (will be resized when video loads)
	if not player.init_texture(640, 360):
		push_error("VideoPlayer: Failed to initialize ExoPlayer texture")
		video_state = VIDEO_STATE_ERROR
		player.queue_free()
		exo_player = null
		return

	# Set the video source
	var success: bool
	if _source.begins_with("http://") or _source.begins_with("https://"):
		success = player.set_source_url(_source)
	else:
		# For local files, we need to fetch them first
		await _async_fetch_and_set_local_source()
		return

	if not success:
		push_error("VideoPlayer: Failed to set ExoPlayer source: ", _source)
		video_state = VIDEO_STATE_ERROR
		player.queue_free()
		exo_player = null
		return

	player.set_looping(_is_looping)

	if _is_playing:
		player.play()


## Fetch local video file and return the absolute file path
## Returns empty string on error (video_state will be set to ERROR)
func _async_fetch_local_video() -> String:
	var content_mapping := Global.scene_runner.get_scene_content_mapping(dcl_scene_id)
	var file_hash = content_mapping.get_hash(_source)

	if file_hash.is_empty():
		push_error("VideoPlayer: Could not find hash for local file: ", _source)
		video_state = VIDEO_STATE_ERROR
		return ""

	var promise = Global.content_provider.fetch_video(file_hash, content_mapping)
	var res = await PromiseUtils.async_awaiter(promise)
	if res is PromiseError:
		printerr("VideoPlayer: Error fetching video: ", res.get_error())
		video_state = VIDEO_STATE_ERROR
		return ""

	var local_video_path = Global.content_provider.get_cache_file_path(file_hash)
	return local_video_path.replace("user:/", OS.get_user_data_dir())


## Ensure file has extension for AVPlayer (which needs it to determine format)
## Returns the path with extension (may create a copy if needed)
func _ensure_file_has_extension(absolute_file_path: String) -> String:
	var extension = _source.get_extension()
	if extension.is_empty():
		return absolute_file_path

	var path_with_ext = absolute_file_path + "." + extension
	var user_path_with_ext = "user://content/" + absolute_file_path.get_file() + "." + extension

	# Check if file with extension already exists
	if FileAccess.file_exists(user_path_with_ext):
		return path_with_ext

	# Create a copy with extension
	# TODO: Optimize by using hard links or storing with extension originally
	var err = DirAccess.copy_absolute(absolute_file_path, path_with_ext)
	if err == OK:
		return path_with_ext

	push_warning("VideoPlayer: Failed to create file with extension, trying without: ", err)
	return absolute_file_path


## Apply local source to a native player (ExoPlayer or AVPlayer)
func _apply_local_source_to_player(player: Node, absolute_file_path: String, player_name: String):
	if player == null:
		return

	var success = player.set_source_local(absolute_file_path)
	if not success:
		push_error(
			"VideoPlayer: Failed to set %s local source: %s" % [player_name, absolute_file_path]
		)
		video_state = VIDEO_STATE_ERROR
		return

	player.set_looping(_is_looping)
	if _is_playing:
		player.play()


func _async_fetch_and_set_local_source():
	var generation := _backend_generation
	var absolute_file_path = await _async_fetch_local_video()
	if absolute_file_path.is_empty() or generation != _backend_generation:
		return
	var player: Node = exo_player
	_apply_local_source_to_player(player, absolute_file_path, "ExoPlayer")


func _async_fetch_and_set_local_source_av_player():
	var generation := _backend_generation
	var absolute_file_path = await _async_fetch_local_video()
	if absolute_file_path.is_empty() or generation != _backend_generation:
		return
	# AVPlayer needs file extension to determine video format
	absolute_file_path = _ensure_file_has_extension(absolute_file_path)
	var player: Node = av_player
	_apply_local_source_to_player(player, absolute_file_path, "AVPlayer")


func _async_init_av_player_backend():
	if not Global.is_ios():
		push_warning("AVPlayer backend only available on iOS, falling back to Noop")
		current_backend = BackendType.NOOP
		_init_noop_backend()
		return

	print("VideoPlayer: Initializing AVPlayer backend for ", _source)

	# Set initial state to loading
	video_state = VIDEO_STATE_LOADING

	# Create AVPlayer child node
	var av_player_scene = load("res://src/decentraland_components/av_player.tscn")
	av_player = av_player_scene.instantiate()
	add_child(av_player)

	# Wait for AVPlayer to be ready
	var generation := _backend_generation
	await get_tree().process_frame
	if generation != _backend_generation:
		return  # a source change disposed this backend while it was getting ready
	var player: Node = av_player

	# Initialize texture with initial size (will be resized when video loads)
	if not player.init_texture(640, 360):
		push_error("VideoPlayer: Failed to initialize AVPlayer texture")
		video_state = VIDEO_STATE_ERROR
		player.queue_free()
		av_player = null
		return

	# Set the video source
	var success: bool
	if _source.begins_with("http://") or _source.begins_with("https://"):
		success = player.set_source_url(_source)
	else:
		# For local files, we need to fetch them first
		await _async_fetch_and_set_local_source_av_player()
		return

	if not success:
		push_error("VideoPlayer: Failed to set AVPlayer source: ", _source)
		video_state = VIDEO_STATE_ERROR
		player.queue_free()
		av_player = null
		return

	player.set_looping(_is_looping)

	if _is_playing:
		player.play()


func _init_noop_backend():
	print("VideoPlayer: Using Noop backend (video playback not available)")
	video_state = VIDEO_STATE_NONE
	video_position = 0.0
	video_length = -1.0


func _process(_delta):
	# Skip processing for NOOP backend (no video playback)
	if current_backend == BackendType.NOOP:
		return

	# Process any pending debounced play/pause commands
	_process_pending_play_state()

	_update_effective_volume()
	_update_video_state()

	# Track first valid frame for native players (ExoPlayer/AVPlayer).
	# Requires BOTH conditions to avoid pink garbage:
	# 1. video_state == PLAYING (player reports active playback)
	# 2. Native player has actually delivered a GPU frame (_frame_count > 0)
	# Without #2, there's a gap where is_playing=true but ExternalTexture has garbage.
	# For LiveKit, _has_received_frame is set in _update_video_state (frames come from Rust).
	if not _has_received_frame and video_state == VIDEO_STATE_PLAYING:
		match current_backend:
			BackendType.AV_PLAYER:
				if av_player and av_player._frame_count > 0:
					_has_received_frame = true
			BackendType.EXO_PLAYER:
				if exo_player and exo_player._frame_count > 0:
					_has_received_frame = true
			_:
				pass


## Process pending play/pause commands after debounce period
func _process_pending_play_state():
	if _pending_play_state < 0:
		return

	var current_time = Time.get_ticks_msec()
	if current_time - _last_play_pause_time < PLAY_PAUSE_DEBOUNCE_MS:
		return

	# Apply the pending state
	if _pending_play_state == 1:
		_apply_play()
	else:
		_apply_pause()
	_pending_play_state = -1


## Calculate and apply effective volume for each backend
## ExoPlayer/AVPlayer: effective_volume = master * scene * video_volume (bypasses Godot audio)
## LiveKit: Only apply video_volume (Godot buses handle master/scene)
func _update_effective_volume():
	match current_backend:
		BackendType.EXO_PLAYER:
			_update_exo_player_volume()
		BackendType.AV_PLAYER:
			_update_av_player_volume()
		BackendType.LIVEKIT:
			_update_livekit_volume()
		_:
			pass


## Calculate effective volume for native players (ExoPlayer/AVPlayer)
## Native players bypass Godot's audio system, so we must apply all volume levels
func _calculate_native_effective_volume() -> float:
	if dcl_muted:
		return 0.0
	var config = Global.get_config()
	var master_volume: float = config.audio_general_volume / 100.0
	var scene_volume: float = config.audio_scene_volume / 100.0
	return master_volume * scene_volume * dcl_volume * _spatial_gain()


## Update volume for native player (ExoPlayer or AVPlayer)
## Returns true if volume was updated, false if skipped (no change or no player)
func _update_native_player_volume(player: Node) -> bool:
	if not player:
		return false

	var effective_volume: float = _calculate_native_effective_volume()

	if absf(effective_volume - _last_effective_volume) < 0.001:
		return false

	_last_effective_volume = effective_volume
	player.set_volume(effective_volume)
	return true


## ExoPlayer bypasses Godot's audio system, so we calculate full effective volume
func _update_exo_player_volume():
	_update_native_player_volume(exo_player)


## AVPlayer bypasses Godot's audio system, so we calculate full effective volume
func _update_av_player_volume():
	_update_native_player_volume(av_player)


## LiveKit uses Godot's AudioStreamPlayer which goes through audio buses
## Godot buses handle master/scene volume, we only apply video's own volume.
## The node is a 2D player, so the spatial rolloff is applied here as well.
func _update_livekit_volume():
	var effective_volume: float = (
		0.0 if (dcl_muted or not _is_playing) else dcl_volume * _spatial_gain()
	)

	if absf(effective_volume - _last_effective_volume) < 0.001:
		return

	_last_effective_volume = effective_volume
	var db_volume: float = (
		-80.0 if effective_volume <= 0.0 else maxf(-80.0, linear_to_db(effective_volume))
	)
	self.volume_db = db_volume


## Unity's linear rolloff for spatial media, folded into the volume because no
## backend reaches a Godot AudioStreamPlayer3D: ExoPlayer and AVPlayer mix outside
## Godot's audio graph and the LiveKit path runs through a 2D player (#2800).
## Panning needs the decoded PCM in a 3D player, which none of them has.
func _spatial_gain() -> float:
	return spatial_gain(_listener_distance())


## Distance to the audio listener, resolved the way Godot's own 3D players do it.
## Zero when it cannot be resolved, which leaves the video at full volume.
func _listener_distance() -> float:
	if not is_inside_tree():
		return 0.0

	var listener: Node3D = get_viewport().get_audio_listener_3d()
	if listener == null:
		listener = get_viewport().get_camera_3d()
	var source := get_parent() as Node3D
	if listener == null or source == null:
		return 0.0

	return source.global_position.distance_to(listener.global_position)


## Update video state variables based on current backend state
## These variables are polled by Rust to generate CRDT events
func _update_video_state():
	match current_backend:
		BackendType.EXO_PLAYER:
			_update_exo_player_state()
		BackendType.AV_PLAYER:
			_update_av_player_state()
		BackendType.LIVEKIT:
			_update_livekit_state()
		_:
			pass

	# For native players, _has_received_frame is set when update_texture() returns true
	# (i.e., the GPU actually has a valid frame). For LiveKit, it's set here since
	# frames are pushed from Rust and video_state is set to PLAYING on first frame.
	if current_backend == BackendType.LIVEKIT and video_state == VIDEO_STATE_PLAYING:
		_has_received_frame = true


## Poll ExoPlayer state and update video_state/position/length
func _update_exo_player_state():
	if not exo_player:
		return

	var duration: float = exo_player.get_duration()
	var position: float = exo_player.get_position()
	var is_playing: bool = exo_player.is_playing()

	# Update position and length
	video_position = position
	if duration > 0:
		video_length = duration

	# Determine state based on ExoPlayer status
	# Note: is_playing takes priority over duration check because live HLS streams
	# report duration=0 even while actively playing, which would keep state stuck
	# in LOADING and prevent video texture from being displayed.
	if is_playing:
		video_state = VIDEO_STATE_PLAYING
	elif duration <= 0:
		video_state = VIDEO_STATE_LOADING
	else:
		if video_state == VIDEO_STATE_LOADING:
			video_state = VIDEO_STATE_READY
		elif video_state != VIDEO_STATE_READY:
			video_state = VIDEO_STATE_PAUSED


## Poll AVPlayer state and update video_state/position/length
func _update_av_player_state():
	if not av_player:
		return

	var duration: float = av_player.get_duration()
	var position: float = av_player.get_position()
	var is_playing: bool = av_player.is_playing()

	# Update position and length
	video_position = position
	if duration > 0:
		video_length = duration

	# Determine state based on AVPlayer status
	# Note: is_playing takes priority over duration check because live HLS streams
	# report duration=0 even while actively playing, which would keep state stuck
	# in LOADING and prevent video texture from being displayed.
	if is_playing:
		video_state = VIDEO_STATE_PLAYING
	elif duration <= 0:
		video_state = VIDEO_STATE_LOADING
	else:
		if video_state == VIDEO_STATE_LOADING:
			video_state = VIDEO_STATE_READY
		elif video_state != VIDEO_STATE_READY:
			video_state = VIDEO_STATE_PAUSED


func _update_livekit_state():
	# LiveKit state is set to PLAYING by Rust when frames arrive
	# Here we detect buffering/stopped when frames haven't arrived for a while
	# Skip if user manually paused (state managed by _apply_pause/_apply_play)
	if not _is_playing:
		return

	# Only check if we've received at least one frame
	if last_frame_time <= 0:
		return

	var current_time: float = Time.get_ticks_msec() / 1000.0
	var time_since_last_frame: float = current_time - last_frame_time

	if video_state == VIDEO_STATE_PLAYING:
		# If no frames for a short while, we're buffering
		if time_since_last_frame > LIVEKIT_BUFFERING_THRESHOLD:
			video_state = VIDEO_STATE_BUFFERING
	elif video_state == VIDEO_STATE_BUFFERING:
		# If no frames for a long time, stream is likely stopped - show black
		if time_since_last_frame > LIVEKIT_STOPPED_THRESHOLD:
			video_state = VIDEO_STATE_PAUSED
			_has_received_frame = false


# Backend control methods called from Rust
func _backend_play():
	# Debounce rapid play/pause toggles to prevent video player issues
	var current_time = Time.get_ticks_msec()
	if current_time - _last_play_pause_time < PLAY_PAUSE_DEBOUNCE_MS:
		# Defer the play command - will be applied after debounce period
		_pending_play_state = 1
		return

	_last_play_pause_time = current_time
	_pending_play_state = -1
	_apply_play()


func _apply_play():
	_is_playing = true
	_last_effective_volume = -1.0  # Force volume recalculation
	match current_backend:
		BackendType.EXO_PLAYER:
			if exo_player:
				exo_player.play()
		BackendType.AV_PLAYER:
			if av_player:
				av_player.play()
		BackendType.LIVEKIT:
			pass  # Rust will resume updating texture when _is_playing is true
		_:
			pass


func _backend_pause():
	# Debounce rapid play/pause toggles to prevent video player issues
	var current_time = Time.get_ticks_msec()
	if current_time - _last_play_pause_time < PLAY_PAUSE_DEBOUNCE_MS:
		# Defer the pause command - will be applied after debounce period
		_pending_play_state = 0
		return

	_last_play_pause_time = current_time
	_pending_play_state = -1
	_apply_pause()


func _apply_pause():
	_is_playing = false
	_last_effective_volume = -1.0  # Force volume recalculation (mutes LiveKit audio)
	match current_backend:
		BackendType.EXO_PLAYER:
			if exo_player:
				exo_player.pause()
		BackendType.AV_PLAYER:
			if av_player:
				av_player.pause()
		BackendType.LIVEKIT:
			# Freeze last frame - Rust will stop updating texture while _is_playing is false
			video_state = VIDEO_STATE_PAUSED
		_:
			pass


func _backend_set_looping(looping: bool):
	_is_looping = looping
	match current_backend:
		BackendType.EXO_PLAYER:
			if exo_player:
				exo_player.set_looping(looping)
		BackendType.AV_PLAYER:
			if av_player:
				av_player.set_looping(looping)
		_:
			pass


func _backend_seek(position_sec: float):
	match current_backend:
		BackendType.EXO_PLAYER:
			if exo_player:
				exo_player.set_position(position_sec)
		BackendType.AV_PLAYER:
			if av_player:
				av_player.set_position(position_sec)
		BackendType.LIVEKIT:
			pass  # LiveKit is a live stream, seeking not supported
		_:
			pass


func _backend_set_playback_rate(rate: float):
	match current_backend:
		BackendType.EXO_PLAYER:
			if exo_player:
				exo_player.set_playback_rate(rate)
		BackendType.AV_PLAYER:
			if av_player:
				av_player.set_playback_rate(rate)
		BackendType.LIVEKIT:
			pass  # LiveKit is a live stream, playback rate not supported
		_:
			pass


func _backend_dispose():
	_backend_generation += 1
	match current_backend:
		BackendType.EXO_PLAYER:
			if exo_player:
				exo_player.queue_free()
				exo_player = null
		BackendType.AV_PLAYER:
			if av_player:
				av_player.queue_free()
				av_player = null
		_:
			pass

	current_backend = BackendType.NOOP
	_source = ""
	_has_received_frame = false
	# Reset state when disposing - will trigger state change event on next source
	video_state = VIDEO_STATE_NONE
	video_position = 0.0
	video_length = -1.0
	_last_effective_volume = -1.0


func _get_backend_texture() -> Texture2D:
	# Before receiving the first valid frame, ExternalTexture (ExoPlayer/AVPlayer)
	# may contain GPU garbage. Return a black placeholder instead.
	# After the first frame, always return the backend texture so that pause/buffering
	# keeps showing the last valid frame instead of going black.
	if not _has_received_frame:
		return _get_black_placeholder()

	match current_backend:
		BackendType.EXO_PLAYER:
			if exo_player:
				return exo_player.get_texture()
		BackendType.AV_PLAYER:
			if av_player:
				return av_player.get_texture()
		BackendType.LIVEKIT:
			# LiveKit uses dcl_texture which is set from Rust
			return dcl_texture
		_:
			pass
	return null


# LiveKit audio streaming methods
func init_livekit_audio(sample_rate: int, _num_channels: int, _samples_per_channel: int):
	if current_backend != BackendType.LIVEKIT:
		return

	var stream = self.get_stream() as AudioStreamGenerator
	if stream:
		stream.mix_rate = sample_rate
		# Clear buffer on re-init to avoid stale data
		clear_audio_buffer()


func clear_audio_buffer():
	if current_backend != BackendType.LIVEKIT:
		return
	var playback = self.get_stream_playback() as AudioStreamGeneratorPlayback
	if playback:
		playback.clear_buffer()


func stream_buffer(data: PackedVector2Array):
	if current_backend != BackendType.LIVEKIT:
		return

	if not self.playing:
		self.play()

	var playback = self.get_stream_playback() as AudioStreamGeneratorPlayback
	if playback:
		if playback.get_frames_available() >= data.size():
			playback.push_buffer(data)


# Legacy methods for backward compatibility with existing code
func async_request_video(file_hash):
	var content_mapping := Global.scene_runner.get_scene_content_mapping(dcl_scene_id)

	var promise = Global.content_provider.fetch_video(file_hash, content_mapping)
	var res = await PromiseUtils.async_awaiter(promise)
	if res is PromiseError:
		printerr("Error on fetching video: ", res.get_error())
	else:
		_on_video_loaded(file_hash)


func _on_video_loaded(file_hash: String):
	var local_video_path = Global.content_provider.get_cache_file_path(file_hash)
	var absolute_file_path = local_video_path.replace("user:/", OS.get_user_data_dir())
	self.resolve_resource(absolute_file_path)


func init_audio(frame_rate, frames, length, format, bit_rate, frame_size, channels):
	print(
		"audio_stream debug init ",
		frame_rate,
		" - ",
		frames,
		" - ",
		length,
		" - ",
		format,
		" - ",
		bit_rate,
		" - ",
		frame_size,
		" - ",
		channels
	)
