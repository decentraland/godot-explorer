import { Image, StyleSheet, View } from 'react-native';
import { colors, u } from '@dcl/ui-native';
import { ArtFill } from './ArtFill';

export function Thumb({
  uri,
  width,
  height,
  radius = u(4),
  seed,
}: {
  uri: string;
  seed?: string;
  width: number;
  height: number;
  radius?: number;
}) {
  return (
    <View style={[styles.thumb, { width, height, borderRadius: radius }]}>
      {uri ? (
        <Image
          source={{ uri }}
          style={styles.fill}
          resizeMode="cover"
          resizeMethod="resize"
        />
      ) : (
        <ArtFill seed={seed} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: {
    overflow: 'hidden',
    borderWidth: 0.5,
    borderColor: 'rgba(232,185,255,0.5)',
    backgroundColor: colors.purple450,
  },
  fill: { width: '100%', height: '100%' },
});
