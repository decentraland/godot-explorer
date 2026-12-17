extends SceneTree

# Emote props keep their glTF emission in the toon shader (#3540); wearables keep the
# shader's 5× default, which was tuned against the Unity explorer.
#
# Run headless:
#   .bin/godot/godot4_bin --headless --path godot \
#     --script res://src/test/avatar/test_toon_prop_emission.gd

const ASSEMBLER := preload("res://src/decentraland_components/avatar/avatar_mesh_assembler.gd")

var _failures: Array[String] = []


func _initialize() -> void:
	_test_prop_uses_authored_emission()
	_test_prop_keeps_emissive_strength()
	_test_wearable_keeps_shader_default()
	_finish()


# What the glTF importer builds for `emissiveFactor: [f, f, f]`: the factor stored as sRGB.
func _imported_emissive(factor: float, strength := 1.0) -> StandardMaterial3D:
	var mat := StandardMaterial3D.new()
	mat.emission_enabled = true
	mat.emission = Color(factor, factor, factor).linear_to_srgb()
	mat.emission_energy_multiplier = strength
	return mat


func _test_prop_uses_authored_emission() -> void:
	var toon: ShaderMaterial = ASSEMBLER.new(null)._convert_to_toon(_imported_emissive(0.2), true)
	var color: Color = toon.get_shader_parameter("emission_color")
	_expect_near("prop emission_color", color.r, 0.2)
	_expect_near("prop emission_energy", toon.get_shader_parameter("emission_energy"), 1.0)


func _test_prop_keeps_emissive_strength() -> void:
	var mat := _imported_emissive(1.0, 3.0)
	var toon: ShaderMaterial = ASSEMBLER.new(null)._convert_to_toon(mat, true)
	_expect_near("prop emissive strength", toon.get_shader_parameter("emission_energy"), 3.0)


func _test_wearable_keeps_shader_default() -> void:
	var mat := _imported_emissive(0.2)
	var toon: ShaderMaterial = ASSEMBLER.new(null)._convert_to_toon(mat)
	if toon.get_shader_parameter("emission_energy") != null:
		_fail("wearable emission_energy overridden; expected the shader default")
	var color: Color = toon.get_shader_parameter("emission_color")
	_expect_near("wearable emission_color", color.r, mat.emission.r)


func _expect_near(ctx: String, actual, expected: float) -> void:
	if actual == null or absf(float(actual) - expected) > 0.001:
		_fail("%s: got %s, expected %.3f" % [ctx, str(actual), expected])


func _fail(msg: String) -> void:
	_failures.append(msg)


func _finish() -> void:
	if _failures.is_empty():
		print("[test_toon_prop_emission] PASS")
		quit(0)
		return
	for f in _failures:
		printerr(f)
	printerr("[test_toon_prop_emission] FAIL: %d case(s)" % _failures.size())
	quit(1)
