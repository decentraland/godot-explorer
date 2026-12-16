import { View } from 'react-native';

/** Web has no engine surface: the hole stays a transparent view. */
export const GodotSurface = View;

export const hasGodotSurface = (): boolean => false;

