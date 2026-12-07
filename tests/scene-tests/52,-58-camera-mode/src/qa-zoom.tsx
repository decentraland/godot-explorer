import ReactEcs, { Button, UiEntity } from '@dcl/sdk/react-ecs'
import { Color4, Vector3 } from '@dcl/sdk/math'
import {
  type Entity,
  MainCamera,
  Material,
  MeshRenderer,
  Transform,
  VirtualCamera,
  engine
} from '@dcl/sdk/ecs'

export const ZOOM_STEPS = [
  'Tap ZOOM 14. The view moves to the scene camera and narrows smoothly onto the white cube, with no jump: the cube ends about 4 times bigger.',
  'Tap ZOOM 40 (the second level). The view widens at once and the cube gets smaller.',
  'Tap RELEASE. The view widens smoothly back to your avatar, and dragging rotates the camera again.',
  'Tap NO FOV. The scene camera frames the cube as wide as at the start of step 1 (60°). Tap RELEASE.'
]

let camera: Entity | undefined

// The scene camera looks along +Z from (8, 3, 2) at a white cube 12 m away.
function sceneCamera(): Entity {
  if (camera === undefined) {
    const cube = engine.addEntity()
    Transform.create(cube, { position: Vector3.create(8, 3, 14) })
    MeshRenderer.setBox(cube)
    Material.setBasicMaterial(cube, { diffuseColor: Color4.White() })
    camera = engine.addEntity()
    Transform.create(camera, { position: Vector3.create(8, 3, 2) })
  }
  return camera
}

function useCamera(fov: number | undefined): void {
  const entity = sceneCamera()
  VirtualCamera.createOrReplace(entity, {
    fov,
    defaultTransition: { transitionMode: VirtualCamera.Transition.Time(1) }
  })
  MainCamera.createOrReplace(engine.CameraEntity, {
    virtualCameraEntity: entity
  })
}

function release(): void {
  MainCamera.createOrReplace(engine.CameraEntity, {
    virtualCameraEntity: undefined
  })
}

export function ZoomRepro(): ReactEcs.JSX.Element {
  const buttons: Array<[string, () => void]> = [
    [
      'ZOOM 14',
      () => {
        useCamera(14)
      }
    ],
    [
      'ZOOM 40',
      () => {
        useCamera(40)
      }
    ],
    ['RELEASE', release],
    [
      'NO FOV',
      () => {
        useCamera(undefined)
      }
    ]
  ]
  return (
    <UiEntity
      uiTransform={{
        width: '100%',
        flexDirection: 'row',
        flexWrap: 'wrap',
        margin: { top: 12 }
      }}
    >
      {buttons.map(([label, onPress]) => (
        <Button
          key={label}
          value={label}
          variant="primary"
          fontSize={16}
          uiTransform={{
            width: 110,
            height: 44,
            margin: { right: 8, bottom: 8 }
          }}
          onMouseDown={onPress}
        />
      ))}
    </UiEntity>
  )
}
