class_name CinematicPointer
extends RefCounted

# Which finger owns the scene pointer while a virtual camera is active, as pure index
# rules so they are unit-testable headless (see test/player/test_cinematic_pointer.gd).

const NONE := -1


# A press claims the pointer only while no finger holds it.
static func claims(owner: int, pressed: bool) -> bool:
	return pressed and owner == NONE


# Only the owning finger moves the pointer.
static func follows(owner: int, index: int) -> bool:
	return owner != NONE and index == owner


# Only the owning finger's release frees it.
static func frees(owner: int, index: int, pressed: bool) -> bool:
	return not pressed and follows(owner, index)
