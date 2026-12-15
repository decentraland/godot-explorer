import { EasingFunction, Material, MeshRenderer, Transform, Tween, TweenLoop, TweenSequence, engine } from '@dcl/sdk/ecs'
import { Color4, Quaternion, Vector3 } from '@dcl/sdk/math'
import { isQaMode } from 'testing-library/src/qa/panel'
import { spin, tilt } from './spin'

/** In QA mode, the issue's coin in front of the spawn point. */
export function showCoin(): void {
  if (!isQaMode) return
  const coin = engine.addEntity()
  Transform.create(coin, { position: Vector3.create(8, 2, 12), scale: Vector3.create(1.5, 0.1, 1.5), rotation: tilt })
  MeshRenderer.setCylinder(coin)
  Material.setPbrMaterial(coin, { albedoColor: Color4.create(1, 0.8, 0.2, 1) })
  spin(coin)
}

/** In QA mode, a cube patrolling left to right and back: two MoveRotateScale steps in a TL_YOYO sequence. */
export function showPatrol(): void {
  if (!isQaMode) return
  const cube = engine.addEntity()
  const left = Vector3.create(4, 0.5, 11)
  const middle = Vector3.create(8, 1.5, 11)
  const right = Vector3.create(12, 0.5, 11)
  Transform.create(cube, { position: left })
  MeshRenderer.setBox(cube)
  Material.setPbrMaterial(cube, { albedoColor: Color4.Red() })
  const step = (start: Vector3, end: Vector3, scale: number, degrees: number) => ({
    mode: Tween.Mode.MoveRotateScale({
      position: { start, end },
      rotation: { start: Quaternion.fromEulerDegrees(0, degrees - 90, 0), end: Quaternion.fromEulerDegrees(0, degrees, 0) },
      scale: { start: Vector3.create(1, 1, 1), end: Vector3.create(scale, scale, scale) }
    }),
    duration: 1500,
    easingFunction: EasingFunction.EF_EASEQUAD
  })
  Tween.create(cube, step(left, middle, 1, 90))
  TweenSequence.create(cube, { sequence: [step(middle, right, 0.5, 180)], loop: TweenLoop.TL_YOYO })
}
