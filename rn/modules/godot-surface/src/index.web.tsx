import { View } from 'react-native';

/** Web has no engine surface: the hole stays a transparent view. */
export const GodotSurface = View;

export const hasGodotSurface = (): boolean => false;

/**
 * Whether the engine's window is the surface itself (the borrowed view) instead of a full-screen
 * window behind React: the preview is then placed relative to the hole, not to the screen.
 */
export const engineWindowIsHole = (): boolean => false;
