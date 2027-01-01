
import NativeDclGodotSurface from './NativeDclGodotSurface';

/** The engine's view, borrowed into the hole; the sheet drawn after it covers the avatar. */
export type GodotSurfaceSwipe = { nativeEvent: { direction: number } };

export const GodotSurface = NativeDclGodotSurface;

export const hasGodotSurface = (): boolean => GodotSurface != null;

/**
 * Whether the engine's window is the surface itself (the borrowed view) instead of a full-screen
 * window behind React: the preview is then placed relative to the hole, not to the screen.
 */
export const engineWindowIsHole = (): boolean => false;
