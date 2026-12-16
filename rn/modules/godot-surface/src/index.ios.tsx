
import NativeDclGodotSurface from './NativeDclGodotSurface';

/** The engine's view, borrowed into the hole; the sheet drawn after it covers the avatar. */
export type GodotSurfaceSwipe = { nativeEvent: { direction: number } };

export const GodotSurface = NativeDclGodotSurface;

export const hasGodotSurface = (): boolean => GodotSurface != null;
