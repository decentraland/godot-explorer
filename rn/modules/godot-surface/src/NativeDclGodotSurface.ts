import type { ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';
import type { HostComponent } from 'react-native';

interface NativeProps extends ViewProps {}

/** The engine's surface. Fabric maps it to `DclGodotSurfaceView`, which hosts the engine's view. */
export default codegenNativeComponent<NativeProps>(
  'DclGodotSurface',
) as HostComponent<NativeProps>;
