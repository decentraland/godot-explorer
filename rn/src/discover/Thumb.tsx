import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import {
  colors,
  ImageNotFound,
  LinearFill,
  rarityColors,
  u,
} from '@dcl/ui-native';

const PALETTE = [
  [colors.purple350, colors.orange],
  [colors.ruby, colors.purple450],
  [rarityColors.rare.dark, rarityColors.epic.dark],
  [colors.yellow, colors.lavender],
  [colors.teal, colors.purple500],
  [colors.mint, colors.periwinkle],
  [colors.shadow, colors.paleBlack],
  [rarityColors.uncommon.dark, colors.brand],
  [colors.heliotrope, colors.aqua],
  [rarityColors.unique.dark, colors.purple550],
] as const;

type Size = number | `${number}%`;

/** `mock:N` gradient art of the mock API, or undefined for a real URL (and for `mock:error`). */
export function mockArt(uri: string) {
  const mock = uri.startsWith('mock:') ? uri.slice(5) : null;
  if (!mock || mock === 'error') {
    return undefined;
  }
  const [from, to] = PALETTE[Number(mock) % PALETTE.length];
  return (
    <LinearFill
      angle={135}
      stops={[
        { offset: 0, color: from },
        { offset: 1, color: to },
      ]}
    />
  );
}

/** Image with a frame; a failed or `mock:error` image becomes the dark tile with the crossed-image icon. */
export function Thumb({
  uri,
  width,
  height,
  radius = 4,
  bordered = true,
}: {
  uri: string;
  width: Size;
  height: Size;
  radius?: number;
  /** Off when the caller draws its own frame around the image. */
  bordered?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const mock = uri.startsWith('mock:') ? uri.slice(5) : null;
  const broken = failed || mock === 'error' || uri === '';
  const colorsFor =
    mock && mock !== 'error' ? PALETTE[Number(mock) % PALETTE.length] : null;
  return (
    <View
      style={[
        styles.frame,
        { width, height, borderRadius: u(radius) },
        !bordered && styles.unframed,
        broken && styles.broken,
      ]}
    >
      {broken ? (
        <ImageNotFound
          iconSize={typeof width === 'number' ? (width * 0.2448) / u(1) : 36}
          style={{ borderRadius: u(radius) }}
        />
      ) : colorsFor ? (
        <LinearFill
          angle={135}
          stops={[
            { offset: 0, color: colorsFor[0] },
            { offset: 1, color: colorsFor[1] },
          ]}
        />
      ) : (
        <Image
          source={{ uri }}
          style={styles.fill}
          resizeMode="cover"
          resizeMethod="resize"
          onError={() => setFailed(true)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    overflow: 'hidden',
    borderWidth: 0.5,
    borderColor: colors.lavender70,
    backgroundColor: colors.purple450,
  },
  unframed: { borderWidth: 0 },
  broken: { borderWidth: 0, backgroundColor: 'transparent' },
  fill: { width: '100%', height: '100%' },
});
