extends SceneTree

# Unit test for the scene-pointer ownership rules of a virtual camera, extracted from
# MobileCameraInput into CinematicPointer so it runs headless:
#   .bin/godot/godot4_bin --headless --path godot \
#     --script res://src/test/player/test_cinematic_pointer.gd

const Pointer := preload("res://src/logic/player/cinematic_pointer.gd")

var _failures: Array[String] = []


func _initialize() -> void:
	_test_first_press_claims()
	_test_second_finger_cannot_claim()
	_test_only_owner_follows()
	_test_only_owner_release_frees()
	_test_lost_release_leaves_pointer_free_of_other_fingers()
	_finish()


func _test_first_press_claims() -> void:
	if not Pointer.claims(Pointer.NONE, true):
		_fail("a press did not claim a free pointer")
	if Pointer.claims(Pointer.NONE, false):
		_fail("a release claimed the pointer")


func _test_second_finger_cannot_claim() -> void:
	if Pointer.claims(0, true):
		_fail("a second finger claimed a held pointer")


func _test_only_owner_follows() -> void:
	if not Pointer.follows(0, 0):
		_fail("the owner did not follow")
	if Pointer.follows(0, 1):
		_fail("another finger followed")
	if Pointer.follows(Pointer.NONE, 0):
		_fail("a finger followed a free pointer")
	if Pointer.follows(Pointer.NONE, Pointer.NONE):
		_fail("the NONE index followed a free pointer")


func _test_only_owner_release_frees() -> void:
	if not Pointer.frees(2, 2, false):
		_fail("the owner's release did not free the pointer")
	if Pointer.frees(2, 1, false):
		_fail("another finger's release freed the pointer")
	if Pointer.frees(2, 2, true):
		_fail("a press freed the pointer")
	if Pointer.frees(Pointer.NONE, 0, false):
		_fail("a release freed an already free pointer")


# The owner is cleared by its own release arriving in _input even if the control that
# got the press never sees it, so a later press can claim again.
func _test_lost_release_leaves_pointer_free_of_other_fingers() -> void:
	var owner := 0
	if Pointer.frees(owner, 1, false):
		_fail("a stray release cleared the owner")
	if not Pointer.frees(owner, 0, false):
		_fail("the owner's release was not honoured")
	owner = Pointer.NONE
	if not Pointer.claims(owner, true):
		_fail("a new press could not claim after the release")


func _fail(msg: String) -> void:
	_failures.append(msg)


func _finish() -> void:
	if _failures.is_empty():
		print("[test_cinematic_pointer] PASS")
		quit(0)
		return
	for f in _failures:
		printerr(f)
	printerr("[test_cinematic_pointer] FAIL: %d case(s)" % _failures.size())
	quit(1)
