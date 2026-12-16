extends SceneTree

# Regression test: AvatarModifierArea must not affect scene AvatarShape NPCs.
#
# Unity's AvatarModifierAreaHandlerSystem only acts on entities with a player
# Profile; a scene AvatarShape has none. An NPC inside a global hide area must
# stay visible (and keep its passport/nametag state), while players inside the
# same area are still hidden unless listed in excludeIds.
#
# Run headless:
#   Godot --headless --path godot \
#     --script res://src/test/avatar/test_avatar_modifier_area_shape.gd

const AVATAR_SCENE := "res://src/decentraland_components/avatar/avatar.tscn"
const ADDRESS := "0xabcdef0123456789abcdef0123456789abcdef01"


class MockArea:
	extends RefCounted

	var exclude_ids: Array = []
	var avatar_modifiers: Array = []

	func _init(p_exclude_ids: Array = [], p_avatar_modifiers: Array = []) -> void:
		exclude_ids = p_exclude_ids
		avatar_modifiers = p_avatar_modifiers


func _initialize() -> void:
	process_frame.connect(_run, CONNECT_ONE_SHOT)


func _run() -> void:
	var failures: Array[String] = []
	# Left out of the tree, so avatar.gd's _ready() (and its loading) never runs:
	# wire the two @onready nodes the code under test touches by hand.
	var avatar = load(AVATAR_SCENE).instantiate()
	avatar.click_area = avatar.get_node("ClickArea")
	avatar.avatar_modifier_area_detector = avatar.get_node("avatar_modifier_area_detector")
	avatar.nickname_quad = null

	var hide_all := MockArea.new([], [0, 1, 2])

	# Scene NPC: no player Profile, so no modifier applies.
	avatar.is_avatar_shape = true
	avatar.avatar_id = "carer"
	avatar._on_set_avatar_modifier_area([hide_all])
	_expect(failures, "NPC stays visible in hide area", avatar.visible, true)
	_expect(failures, "NPC keeps passport enabled", avatar.passport_disabled, false)
	_expect(failures, "NPC keeps nametag enabled", avatar.nametag_hidden, false)

	# Player: still hidden, disabled and nametagged off unless excluded.
	avatar.is_avatar_shape = false
	avatar.avatar_id = ADDRESS
	avatar.visible = true
	avatar._on_set_avatar_modifier_area([hide_all])
	_expect(failures, "player hidden by hide area", avatar.visible, false)
	_expect(failures, "player passport disabled", avatar.passport_disabled, true)
	_expect(failures, "player nametag hidden", avatar.nametag_hidden, true)

	# Excluded player stays unaffected.
	avatar.visible = true
	avatar._on_set_avatar_modifier_area([MockArea.new([ADDRESS], [0, 1, 2])])
	_expect(failures, "excluded player stays visible", avatar.visible, true)
	_expect(failures, "excluded player keeps passport", avatar.passport_disabled, false)
	_expect(failures, "excluded player keeps nametag", avatar.nametag_hidden, false)

	avatar.free()

	if failures.is_empty():
		print("[test_avatar_modifier_area_shape] PASS")
		quit(0)
		return
	for f in failures:
		printerr(f)
	printerr("[test_avatar_modifier_area_shape] FAIL: %d case(s) failing" % failures.size())
	quit(1)


func _expect(failures: Array[String], case_name: String, actual: bool, expected: bool) -> void:
	if actual != expected:
		failures.append("[%s] expected %s, got %s" % [case_name, expected, actual])
