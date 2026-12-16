import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { border, colors, space } from './tokens';

/** The caption that starts a group of settings: `Title/Section Caps` in Lavender Light over a 1 px
 * divider. The frames draw it as a plain `Title-Section` frame (8 / 12 padding); it is not a Figma
 * component yet. `spaceAfter` is the room under the divider, a `space` token.
 */
export function SectionTitle({
  title,
  spaceAfter = space.lg,
}: {
  title: string;
  spaceAfter?: number;
}) {
  return (
    <View style={[styles.root, { marginBottom: spaceAfter }]}>
      <AppText variant="Title/Section Caps" style={styles.text}>
        {title}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    paddingTop: space.xs,
    paddingBottom: space.sm,
    borderBottomWidth: border.thin,
    borderBottomColor: colors.lavenderLight,
  },
  text: { color: colors.lavenderLight },
});
