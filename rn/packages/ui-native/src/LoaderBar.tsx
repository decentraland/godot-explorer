import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { LinearFill } from './Gradient';
import { alpha, colors, radius, space } from './tokens';
import { u } from './scale';

// Raw in Figma too: the draft's inner shadow has no token.
const INNER_SHADOW = [
  {
    inset: true,
    offsetX: 0,
    offsetY: 0,
    blurRadius: u(1.875),
    spreadDistance: u(1.40625),
    color: 'rgba(62,59,59,0.25)',
  },
];

const STOPS = [
  { offset: 0, color: colors.lavender },
  { offset: 1, color: colors.purple350 },
];

/** The loading screen's progress bar; `progress` is 0..1. Width comes from the container. With
 * `caption` and `value` (the resources line, the percent) it draws them above the bar, as the
 * `Loading-Tip` frames do.
 * Figma Loader/Bar: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1273-2
 */
export function LoaderBar({
  progress,
  label,
  caption,
  value,
}: {
  progress: number;
  /** What is loading, already translated; `caption` by default. */
  label?: string;
  /** Left of the row above the bar, Caption3. */
  caption?: string;
  /** Right of the row above the bar, H6. */
  value?: string;
}) {
  const clamped = Math.min(1, Math.max(0, progress));
  const bar = (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? caption}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      style={styles.track}
    >
      <View style={[styles.shade, styles.round]} pointerEvents="none" />
      <View style={[styles.progress, { width: `${clamped * 100}%` }]}>
        <LinearFill
          stops={STOPS}
          start={{ x: 1.418, y: 0.5 }}
          end={{ x: 0.217, y: 1.087 }}
        />
        <View style={[styles.shade, styles.leftRound]} pointerEvents="none" />
      </View>
    </View>
  );
  if (caption === undefined && value === undefined) {
    return bar;
  }
  return (
    <View style={styles.labelled}>
      <View style={styles.labels}>
        <AppText variant="Caption3">{caption}</AppText>
        <AppText variant="H6">{value}</AppText>
      </View>
      {bar}
    </View>
  );
}

const styles = StyleSheet.create({
  labelled: { alignSelf: 'stretch', gap: space.xs },
  labels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  track: {
    alignSelf: 'stretch',
    height: u(8),
    borderRadius: radius.pill,
    overflow: 'hidden',
    backgroundColor: alpha['shadow-90'],
  },
  progress: {
    height: '100%',
    borderTopLeftRadius: radius.pill,
    borderBottomLeftRadius: radius.pill,
    overflow: 'hidden',
  },
  // Its own layer on top: an inset shadow on the box itself would sit under the gradient.
  shade: { ...StyleSheet.absoluteFill, boxShadow: INNER_SHADOW },
  round: { borderRadius: radius.pill },
  leftRound: {
    borderTopLeftRadius: radius.pill,
    borderBottomLeftRadius: radius.pill,
  },
});
