import { StyleSheet, View } from 'react-native';
import { BrandBackground, LinearFill } from '@dcl/ui-native';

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
    return <BrandBackground glow />;
  }
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearFill stops={LAVENDER} angle={30} />
    </View>
  );
}
