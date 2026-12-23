import { StyleSheet, View } from 'react-native';
import {
  AvatarBackground,
  BrandBackground,
  LinearFill,
  u,
} from '@dcl/ui-native';

export type Backdrop = 'purple' | 'lavender';

const LAVENDER = [
  { offset: 0, color: '#C9A0F5' },
  { offset: 0.5, color: '#E8B9FF' },
  { offset: 1, color: '#F4D8FF' },
];

/** Gradient the avatar stands on; Godot draws the 3D avatar over it. */
export function ProfileBackdrop({
  variant = 'purple',
}: {
  variant?: Backdrop;
}) {
  if (variant === 'purple') {
    return (
      <View style={styles.backdrop} pointerEvents="none">
        <BrandBackground glow />
        <AvatarBackground style={styles.spotlight} />
      </View>
    );
  }
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearFill stops={LAVENDER} angle={30} />
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  // The spotlight in 9:509 is centered on the screen, not on the visible part above the sheet.
  spotlight: {
    width: u(1463.5),
    height: u(1573.5),
    top: -u(442.5),
    left: '50%',
    marginLeft: -u(731.75),
  },
});
