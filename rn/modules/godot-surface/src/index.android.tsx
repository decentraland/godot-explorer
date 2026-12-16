import NativeDclGodotSurface from './NativeDclGodotSurface';

export type GodotSurfaceSwipe = { nativeEvent: { direction: number } };

export const GodotSurface = NativeDclGodotSurface;

export const hasGodotSurface = (): boolean => GodotSurface != null;
