import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Icon, IconName } from './Icon';
import { alpha, color, colors, radius, space } from './tokens';
import { u } from './scale';

/** A tip: its `Icon/Menu` glyph in Lavender Light and the text (B3) on Deep Purple 70 with a
 * Lavender 70 stroke. The loading screen's `Tips` card; it fills its parent's width. */
export function Tip({ icon, text }: { icon: IconName; text: string }) {
  return (
    <View style={styles.card}>
      <Icon name={icon} size={22} color={colors.lavenderLight} />
      <AppText variant="B3" style={styles.text}>
        {text}
      </AppText>
      {/* Figma's stroke is inside the box: as a border it would add to the padding. */}
      <View style={styles.stroke} pointerEvents="none" />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space['18'],
    borderRadius: radius.sm,
    backgroundColor: alpha['deep-purple-70'],
  },
  text: { flex: 1 },
  stroke: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.sm,
    borderWidth: u(0.5),
    borderColor: color.border.menu,
  },
});
