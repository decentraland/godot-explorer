import { Platform } from 'react-native';
import NativeDclGodotSurface from './NativeDclGodotSurface';

/**
 * Fallback for platforms without a variant of their own: the engine's view is placed by React.
 */
export type GodotSurfaceSwipe = { nativeEvent: { direction: number } };

export const GodotSurface = NativeDclGodotSurface;

export const hasGodotSurface = (): boolean =>
  (Platform.OS === 'ios' || Platform.OS === 'android') && GodotSurface != null;

/**
 * Whether the engine's window is the surface itself (the borrowed view) instead of a full-screen
 * window behind React: the preview is then placed relative to the hole, not to the screen.
 */
export const engineWindowIsHole = (): boolean => false;
