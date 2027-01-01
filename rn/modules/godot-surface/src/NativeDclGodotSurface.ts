import type { ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';
import type { HostComponent } from 'react-native';
import type { DirectEventHandler, Int32 } from 'react-native/Libraries/Types/CodegenTypes';

type SwipeEvent = Readonly<{ direction: Int32 }>;

interface NativeProps extends ViewProps {
  /** A vertical drag the engine does not use: 1 up, -1 down. */
  onSwipe?: DirectEventHandler<SwipeEvent>;
}

/** The engine's surface. Fabric maps it to `DclGodotSurfaceView`, which hosts the engine's view. */
export default codegenNativeComponent<NativeProps>(
  'DclGodotSurface',
) as HostComponent<NativeProps>;
