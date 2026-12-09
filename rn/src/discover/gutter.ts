import { Dimensions } from 'react-native';
import { SCALE } from '@dcl/ui-native';

/** Design dp to add on each side of the 360 dp Figma column on a phone wider than the frame. */
export const sideGutter = (width: number, height: number, scale: number) =>
  Math.max(0, (Math.min(width, height) / scale - 360) / 2);

const { width, height } = Dimensions.get('window');
export const SIDE = sideGutter(width, height, SCALE);
