import { ReactNode, useState } from 'react';
import { Animated, Image, Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { LinearFill } from './Gradient';
import { IconButton } from './IconButton';
import { ImageNotFound } from './ImageNotFound';
import { colors, radius, space } from './tokens';
import { u } from './scale';

/** Selected card in dp (Figma 624×350); `State=Default` is the same card at 530×300. */
export const FEATURE = { width: 312, height: 175, defaultScale: 530 / 624 };

const SCRIM = [
  { offset: 0, color: colors.shadow, opacity: 0 },
  { offset: 1, color: colors.shadow, opacity: 0.9 },
];

/** Figma `Feature`: the Discover banner. `State=Selected` adds the bottom gradient, the two-line
 * name and the Ruby JumpIn square; `State=Default` is the smaller image alone. In a carousel,
 * `progress` (0 = Default, 1 = Selected) drives the scale and the fade between the two.
 * Figma Feature: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=819-3463
 */
export function Feature({
  title,
  image,
  fallbackImage,
  art,
  state = 'Selected',
  progress,
  onPress,
  onJump,
  jumpLabel,
  action,
}: {
  title: string;
  /** Image URL; empty or failing shows `ImageNotFound`. */
  image?: string;
  /** Tried once when `image` fails, before `ImageNotFound`. */
  fallbackImage?: string;
  /** Drawn in place of `image` (mock art). */
  art?: ReactNode;
  /** Only the Selected card takes presses on its content. */
  state?: 'Selected' | 'Default';
  progress?: Animated.AnimatedInterpolation<number> | Animated.Value;
  onPress: () => void;
  /** The JumpIn square; defaults to `onPress`. */
  onJump?: () => void;
  jumpLabel: string;
  /** Replaces the name and JumpIn row (a screen that draws its own call to action). */
  action?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const [retried, setRetried] = useState(false);
  const selected = state === 'Selected';
  const shown = progress ?? (selected ? 1 : 0);
  const scale =
    progress?.interpolate({
      inputRange: [0, 1],
      outputRange: [FEATURE.defaultScale, 1],
    }) ?? (selected ? 1 : FEATURE.defaultScale);
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={onPress}
        style={styles.card}
      >
        {!art && (!image || failed) ? (
          <ImageNotFound iconSize={FEATURE.width * 0.2448} />
        ) : (
          art ?? (
            <Image
              source={{ uri: retried ? fallbackImage : image }}
              style={styles.fill}
              resizeMode="cover"
              resizeMethod="resize"
              onError={() =>
                fallbackImage && !retried ? setRetried(true) : setFailed(true)
              }
            />
          )
        )}
        <Animated.View
          style={[styles.scrim, { opacity: shown }]}
          pointerEvents="none"
        >
          <LinearFill stops={SCRIM} />
        </Animated.View>
        <View style={styles.border} pointerEvents="none" />
        <Animated.View
          style={[StyleSheet.absoluteFill, { opacity: shown }]}
          pointerEvents={selected ? 'box-none' : 'none'}
        >
          {action ?? (
            <View style={styles.row}>
              <AppText
                variant="Pill/Large"
                numberOfLines={2}
                style={styles.title}
              >
                {title}
              </AppText>
              <IconButton
                variant="primary"
                icon="jumpIn"
                accessibilityLabel={jumpLabel}
                onPress={onJump ?? onPress}
              />
            </View>
          )}
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: u(FEATURE.width),
    height: u(FEATURE.height),
    borderRadius: radius.sm,
    overflow: 'hidden',
    backgroundColor: colors.purple450,
  },
  fill: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  border: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.sm,
    borderWidth: 0.5,
    borderColor: colors.lavenderLight,
  },
  scrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: u(84.5),
  },
  row: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xl,
    paddingHorizontal: space.xl,
    paddingVertical: space['30'],
  },
  title: { flex: 1, color: colors.snow },
});
