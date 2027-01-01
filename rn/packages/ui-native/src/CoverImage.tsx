import { ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { BrandBackground } from './BrandBackground';
import { LinearFill } from './Gradient';
import { RemoteImage } from './RemoteImage';
import { colors } from './tokens';
import { u } from './scale';

const OVERLAY = [
  { offset: 0.202, color: colors.loadingOverlay },
  { offset: 1, color: colors.purple350, opacity: 0 },
];
// The frames' Scene-Image: 1624×911 px, 12 px past each side, its bottom on the screen's.
const BLEED = u(6);
const RATIO = 911 / 1624;

/** The loading screen's background (`Loading-Tip` frames): the place picture in the frames'
 * 16:9 box, lightly blurred, under the gradient from the left; `BrandBackground` (Plain) below
 * it, which is all that shows without a picture or while it loads. `art` replaces the picture
 * (the mock art of previews). Fills its parent. */
export function CoverImage({ uri, art }: { uri?: string; art?: ReactNode }) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const picture =
    art ??
    (uri ? (
      <RemoteImage
        uri={uri}
        style={StyleSheet.absoluteFill}
        resizeMode="cover"
        blurRadius={u(1)}
      />
    ) : null);
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      onLayout={event => setSize(event.nativeEvent.layout)}
    >
      <BrandBackground />
      {picture && size.width > 0 ? (
        <View
          style={[
            styles.scene,
            {
              height: Math.max((size.width + 2 * BLEED) * RATIO, size.height),
            },
          ]}
        >
          {picture}
        </View>
      ) : null}
      <LinearFill stops={OVERLAY} angle={90} />
    </View>
  );
}

const styles = StyleSheet.create({
  scene: { position: 'absolute', left: -BLEED, right: -BLEED, bottom: 0 },
});
