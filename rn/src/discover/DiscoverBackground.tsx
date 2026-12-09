import { StyleSheet, View } from 'react-native';
import { BrandBackground } from '@dcl/ui-native';

/** The brand background with its glows (`Background` Type=Glow). */
export function DiscoverBackground() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <BrandBackground glow />
    </View>
  );
}
