import { Platform } from 'react-native';
import NativeDclGodotSurface from './NativeDclGodotSurface';

/**
 * The engine's view placed by React. Only iOS has the native side; everywhere else it is absent and
 * callers fall back to a plain transparent view (the engine is not part of those builds).
 */
export const GodotSurface = NativeDclGodotSurface;

export const hasGodotSurface = (): boolean =>
  Platform.OS === 'ios' && GodotSurface != null;
