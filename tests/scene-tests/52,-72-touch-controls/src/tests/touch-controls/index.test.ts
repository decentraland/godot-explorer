import {
  CameraMode,
  CameraType,
  type Entity,
  InputAction,
  MainCamera,
  PrimaryPointerInfo,
  TouchScreenControls,
  Transform,
  VirtualCamera,
  engine,
  inputSystem
} from '@dcl/sdk/ecs'
import { movePlayerTo } from '~system/RestrictedActions'
import { Color4, Vector3 } from '@dcl/sdk/math'
import { UiEntity } from '@dcl/sdk/react-ecs'
import { test } from 'testing-library/src/testing'
import { assert } from 'testing-library/src/testing/assert'
import { type TestFunctionContext } from 'testing-library/src/testing/types'
import { assertMovePlayerTo } from 'testing-library/src/utils/helpers'
import { joystick, look, loseFocus, pinch, touch } from 'testing-library/src/utils/input'
import { CustomReactEcsRenderer } from 'testing-library/src/utils/ui'

const START = Vector3.create(8, 0, 2)
const FACING = Vector3.create(8, 1, 16)

async function restart(context: TestFunctionContext): Promise<void> {
  await assertMovePlayerTo(context, START, FACING)
  await context.helpers.waitNTicks(20)
}

/** The camera's heading in degrees: 0 faces +z, 90 faces +x. */
function cameraHeading(): number {
  const forward = Vector3.rotate(Vector3.Forward(), Transform.get(engine.CameraEntity).rotation)
  return (Math.atan2(forward.x, forward.z) * 180) / Math.PI
}

function cameraMode(): CameraType | undefined {
  return CameraMode.getOrNull(engine.CameraEntity)?.mode
}

test('touch controls: the joystick pushed forward walks the player forward', async function (context) {
  await restart(context)
  const from = Transform.get(engine.PlayerEntity).position
  await joystick(context, { x: 0, y: -1 }, 1, 60)
  await context.helpers.waitNTicks(30)
  const to = Transform.get(engine.PlayerEntity).position
  assert(to.z - from.z > 3, `the player moved ${to.z - from.z} m forward, expected more than 3`)
  assert(Math.abs(to.x - from.x) < 0.5, `the player drifted ${to.x - from.x} m sideways`)
})

test('touch controls: dragging right turns the camera right', async function (context) {
  await restart(context)
  const before = cameraHeading()
  await look(context, { x: 300, y: 0 }, 20)
  const turned = cameraHeading() - before
  assert(turned > 10, `the camera turned ${turned} degrees, expected more than 10 to the right`)
})

test('touch controls: spreading two fingers goes first person, pinching goes back', async function (context) {
  await restart(context)
  assert(cameraMode() === CameraType.CT_THIRD_PERSON, `the test starts in third person, not ${cameraMode()}`)
  await pinch(context, 200, 20)
  assert(cameraMode() === CameraType.CT_FIRST_PERSON, `after spreading the camera is ${cameraMode()}, expected first person`)
  await pinch(context, -200, 20)
  assert(cameraMode() === CameraType.CT_THIRD_PERSON, `after pinching the camera is ${cameraMode()}, expected third person`)
})

// #2885: a scene that switches to a VirtualCamera and back (as cs-1.6 does for its zoom and death
// cam) must leave touch look working. Set up like cs-1.6's ensureCamera: one camera at eye height,
// instant transition; released by deleting MainCamera.
function sceneCamera(): Entity {
  const camera = engine.addEntity()
  const eye = Transform.get(engine.CameraEntity).position
  Transform.create(camera, { position: { ...eye } })
  VirtualCamera.create(camera, { defaultTransition: { transitionMode: VirtualCamera.Transition.Time(0) } })
  return camera
}

async function expectLookTurns(context: TestFunctionContext, what: string): Promise<void> {
  const before = cameraHeading()
  await look(context, { x: 300, y: 0 }, 20)
  const turned = cameraHeading() - before
  assert(turned > 10, `${what}: the camera turned ${turned} degrees, expected more than 10 to the right`)
}

/** The scene pointer as the scene reads it: how far across the screen, and whether it is held. */
type ExpectPointer = (x: number, held: boolean, when: string) => void

/** Runs `run` with a scene camera on, then lifts every finger and gives the view back. */
async function aim(context: TestFunctionContext, run: (expectPointer: ExpectPointer) => Promise<void>): Promise<void> {
  await restart(context)
  const camera = sceneCamera()
  MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: camera })
  await context.helpers.waitNTicks(30)
  // The pointer starts at the center.
  const width = 2 * pointerX()
  try {
    await run((x, held, when) => {
      const at = pointerX() / width
      assert(Math.abs(at - x) < 0.01, `${when}: the pointer is at ${at} of the screen, expected ${x}`)
      const isHeld = inputSystem.isPressed(InputAction.IA_POINTER)
      assert(isHeld === held, `${when}: the pointer is ${isHeld ? 'held' : 'up'}`)
    })
  } finally {
    await touch(context, 'lift', 0, across(0.5))
    await touch(context, 'lift', 1, across(0.5))
    MainCamera.deleteFrom(engine.CameraEntity)
    await context.helpers.waitNTicks(30)
    engine.removeEntity(camera)
  }
}

function pointerX(): number {
  const x = PrimaryPointerInfo.get(engine.RootEntity).screenCoordinates?.x
  assert(x !== undefined, 'the scene has no pointer coordinates')
  return x as number
}

/** A point of the open camera area, right of the joystick and above the action buttons. */
function across(x: number): { x: number; y: number } {
  return { x, y: 0.35 }
}

test('touch controls: a scene camera tracks the first finger throughout a drag', async function (context) {
  TouchScreenControls.hideJoystick()
  const positions = new Set<number>()
  const sample = (): void => {
    positions.add(pointerX())
  }
  try {
    await aim(context, async () => {
      const center = pointerX()
      engine.addSystem(sample)
      // The first finger moves left, the second moves right.
      await pinch(context, 160, 20)
      const left = [...positions].filter((x) => x < center)
      assert(left.length > 10, `expected intermediate drag positions left of center, got ${left.length}`)
      assert(Math.max(...positions) <= center, 'the second finger took over the pointer')
    })
  } finally {
    engine.removeSystem(sample)
    TouchScreenControls.deleteFrom(engine.RootEntity)
  }
})

test('touch controls: a second finger neither moves nor releases the scene pointer', async function (context) {
  await aim(context, async (expectPointer) => {
    await touch(context, 'press', 0, across(0.6))
    expectPointer(0.6, true, 'the first finger pressed')
    await touch(context, 'press', 1, across(0.75))
    await touch(context, 'drag', 1, across(0.8))
    await touch(context, 'lift', 1, across(0.8))
    expectPointer(0.6, true, 'a second finger came and went')
    await touch(context, 'drag', 0, across(0.65))
    expectPointer(0.65, true, 'the first finger moved on')
    await touch(context, 'press', 1, across(0.8))
    await touch(context, 'lift', 0, across(0.65))
    await touch(context, 'drag', 1, across(0.75))
    expectPointer(0.65, false, 'the first finger lifted before the second')
    await touch(context, 'lift', 1, across(0.75))
    await touch(context, 'press', 1, across(0.7))
    expectPointer(0.7, true, 'a fresh press')
  })
})

test('touch controls: the scene pointer stays on the aiming finger while walking', async function (context) {
  await aim(context, async (expectPointer) => {
    const from = Transform.get(engine.PlayerEntity).position.z
    const walk = joystick(context, { x: 0, y: -1 }, 1, 40)
    await context.helpers.waitNTicks(4)
    await touch(context, 'press', 1, across(0.6))
    await touch(context, 'drag', 1, across(0.7))
    expectPointer(0.7, true, 'aiming with the joystick held')
    await walk
    expectPointer(0.7, true, 'the joystick finger lifted')
    const walked = Transform.get(engine.PlayerEntity).position.z - from
    assert(walked > 1, `the player walked ${walked} m while aiming, expected more than 1`)
    await touch(context, 'lift', 1, across(0.7))
    expectPointer(0.7, false, 'the aiming finger lifted')
  })
})

test('touch controls: a drag over scene UI keeps the scene pointer', async function (context) {
  let taps = 0
  CustomReactEcsRenderer.setUiRenderer(() =>
    UiEntity({
      uiTransform: { positionType: 'absolute', position: { left: '70%', top: '20%' }, width: '10%', height: '30%' },
      uiBackground: { color: Color4.Red() },
      onMouseDown: () => {
        taps++
      }
    })
  )
  try {
    await aim(context, async (expectPointer) => {
      await touch(context, 'press', 0, across(0.6))
      await touch(context, 'press', 1, across(0.75))
      await touch(context, 'lift', 1, across(0.75))
      assert(taps === 1, `a second finger tapped the scene's button ${taps} times, expected 1`)
      expectPointer(0.6, true, 'a second finger tapped scene UI')
      await touch(context, 'drag', 0, across(0.75))
      expectPointer(0.75, true, 'the drag is over scene UI')
      await touch(context, 'drag', 0, across(0.85))
      expectPointer(0.85, true, 'the drag left scene UI')
      assert(taps === 1, 'the drag pressed the scene UI under it')
    })
  } finally {
    CustomReactEcsRenderer.destroy()
  }
})

test('touch controls: a lost release does not leave the scene pointer stuck', async function (context) {
  await aim(context, async (expectPointer) => {
    await touch(context, 'press', 0, across(0.6))
    await touch(context, 'press', 0, across(0.7))
    expectPointer(0.7, true, 'the same finger index pressed again')
    // iOS reports a cancelled touch as a release at (-1, -1).
    await touch(context, 'lift', 0, { x: -1, y: -1 })
    expectPointer(0.7, false, 'the touch was cancelled')

    // iOS cancels one finger and renumbers the one still down: finger 1 goes on as finger 0.
    const walk = joystick(context, { x: 0, y: -1 }, 1, 10)
    await context.helpers.waitNTicks(4)
    await touch(context, 'press', 1, across(0.6))
    await walk
    await touch(context, 'drag', 0, across(0.65))
    expectPointer(0.6, false, 'the aiming finger was renumbered')
    await touch(context, 'lift', 0, across(0.65))
    await touch(context, 'press', 0, across(0.7))
    expectPointer(0.7, true, 'the next press after that')
  })
})

test('touch controls: losing focus or the scene camera mid-drag releases the scene pointer', async function (context) {
  await aim(context, async (expectPointer) => {
    await touch(context, 'press', 0, across(0.6))
    await loseFocus(context)
    expectPointer(0.6, false, 'the app lost focus')
    await touch(context, 'press', 0, across(0.7))
    expectPointer(0.7, true, 'a press after coming back')
    MainCamera.deleteFrom(engine.CameraEntity)
    await context.helpers.waitNTicks(40)
    assert(!inputSystem.isPressed(InputAction.IA_POINTER), 'the pointer is still held on the player camera')
    await touch(context, 'lift', 0, across(0.7))
    await expectLookTurns(context, 'after leaving mid-drag')
  })
})

test('touch controls: dragging turns the camera after a scene camera is released', async function (context) {
  await restart(context)
  const camera = sceneCamera()
  MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: camera })
  await context.helpers.waitNTicks(30)
  // While the scene camera is on, the scene points the view: a drag must not turn it.
  const held = cameraHeading()
  await look(context, { x: 300, y: 0 }, 20)
  assert(Math.abs(cameraHeading() - held) < 2, `the scene camera turned ${cameraHeading() - held} degrees with a drag`)
  MainCamera.deleteFrom(engine.CameraEntity)
  await context.helpers.waitNTicks(30)
  await expectLookTurns(context, 'after the release')
  engine.removeEntity(camera)
})

test('touch controls: dragging turns the camera after a release during a teleport', async function (context) {
  await restart(context)
  const camera = sceneCamera()
  MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: camera })
  await context.helpers.waitNTicks(30)
  // The #2885 race: released in the frame of a teleport, set again the next frame, released again.
  void movePlayerTo({ newRelativePosition: START, cameraTarget: FACING })
  MainCamera.deleteFrom(engine.CameraEntity)
  await context.helpers.waitNTicks(1)
  MainCamera.createOrReplace(engine.CameraEntity, { virtualCameraEntity: camera })
  await context.helpers.waitNTicks(1)
  MainCamera.deleteFrom(engine.CameraEntity)
  await context.helpers.waitNTicks(30)
  await expectLookTurns(context, 'after the teleport race')
  engine.removeEntity(camera)
})
