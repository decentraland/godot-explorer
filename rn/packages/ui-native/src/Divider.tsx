import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { colors } from './tokens';
import { u } from './scale';

export type DividerTone = 'white30' | 'lavender50' | 'pearl';

const TONE: Record<DividerTone, string> = {
  white30: colors.white30,
  lavender50: colors.lavender50,
  pearl: colors.pearl,
};

/** A hairline rule, across its parent or `vertical` and `length` long (design units, like `Icon`).
 * The Discover sheets draw three: Lavender 50 above each block, Pearl between the details and White 30
 * under the place's details. Figma draws them as 1 px lines or top strokes, not as a component.
 */
export function Divider({
  tone = 'lavender50',
  vertical = false,
  length = 24,
  style,
}: {
  tone?: DividerTone;
  vertical?: boolean;
  /** `vertical` only: the line's height. */
  length?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        vertical
          ? { width: StyleSheet.hairlineWidth, height: u(length) }
          : styles.across,
        { backgroundColor: TONE[tone] },
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  across: { alignSelf: 'stretch', height: StyleSheet.hairlineWidth },
});
