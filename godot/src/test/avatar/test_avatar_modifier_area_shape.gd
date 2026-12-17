extends SceneTree

const ADDRESS := "0x1111111111111111111111111111111111111111"
const AVATAR_SCENE := "res://src/decentraland_components/avatar/avatar.tscn"


# test-gdscript also discovers this case on Linux, independently of --scene-test.
func _initialize() -> void:
	process_frame.connect(_async_run, CONNECT_ONE_SHOT)


func _async_run() -> void:
	var result := await async_test(self)
	if result.get("fail", 1) == 0:
		print("[test_avatar_modifier_area_shape] PASS")
		quit(0)
	else:
		printerr(result.get("text_detail_failed", "Scene test did not finish"))
		quit(1)


static func async_test(tree: SceneTree) -> Dictionary:
	var failures: Array[String] = []
	# Complete shader warmup before spawning the fixture so no timer outlives the scene.
	var warmup := Node3D.new()
	tree.root.add_child(warmup)
	var reveal = load("res://src/decentraland_components/avatar/avatar_spawn_reveal.gd")
	await reveal.new(warmup).async_warm_shader()
	warmup.free()

	var scene := DclTestingTools.create_avatar_modifier_scene()
	var area = scene.find_child("AvatarModifierArea", true, false)
	var shapes := scene.find_children("AvatarShape", "", true, false)
	var player = load(AVATAR_SCENE).instantiate()
	player.avatar_id = ADDRESS
	scene.add_child(player)
	tree.root.add_child(scene)

	# This local scene has no realm to assign parcel ids. Keep the real area detectors active.
	var avatars := shapes.duplicate()
	avatars.append(player)
	for avatar in avatars:
		avatar.current_parcel_scene_id = scene.get_scene_id()
		avatar.set_process(false)
		avatar._spawn_reveal.start()
		avatar._spawn_reveal.tick(reveal.GHOST_IN_DURATION)

	# An ignored area and a missed collision look identical on an NPC. Require physical overlap.
	for frame in 60:
		await tree.physics_frame
		if avatars.all(func(a): return a.avatar_modifier_area_detector.overlaps_area(area)):
			break
	for avatar in avatars:
		if (
			avatar.current_parcel_scene_id != area.scene_id
			or not avatar.avatar_modifier_area_detector.overlapping_areas.has(area)
		):
			failures.append("%s never entered the scene's modifier area" % avatar.name)

	if not area.exclude_ids.is_empty():
		failures.append("BYF starts with empty excludeIds")
	var ids := ["carer", ADDRESS]
	for npc in shapes:
		ids.erase(npc.avatar_id)
		var body = npc.get_node("__ghost").find_children("*", "MeshInstance3D", true, false)
		if (
			not npc.is_avatar_shape
			or not body.any(func(mesh): return mesh.mesh != null and mesh.is_visible_in_tree())
		):
			failures.append("%s: scene body hidden in hide area" % npc.avatar_id)
		if npc.nametag_hidden or npc.passport_disabled:
			failures.append("%s: unexpected NPC modifiers" % npc.avatar_id)
	if not ids.is_empty() or shapes.size() != 2:
		failures.append("Expected carer and address-shaped NPCs; missing %s" % str(ids))
	if player.visible or not player.nametag_hidden or player.passport_disabled:
		failures.append("Expected the area to hide the player and nametag only")

	area.avatar_modifiers.append(1)  # DisablePassports
	for avatar in avatars:
		avatar.try_show()
		if avatar.passport_disabled != (avatar == player):
			failures.append("DisablePassports: unexpected state for %s" % avatar.avatar_id)
	area.exclude_ids.append(ADDRESS)
	player.try_show()
	if not player.is_visible_in_tree() or player.nametag_hidden or player.passport_disabled:
		failures.append("excludeIds did not restore the player")
	scene.free()
	return {
		"text": "test_avatar_modifier_area_shape: %s" % ("PASS" if failures.is_empty() else "FAIL"),
		"text_detail_failed": "\n".join(failures),
		"fail": failures.size(),
	}
