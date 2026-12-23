import { ReactNode } from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { DataNotice } from './DataNotice';
import { colors, radius } from './tokens';
import { u } from './scale';

// Figma's 624×368 image of the Discover sheets.
const HERO_RATIO = 624 / 368;

/** The image of a place, event or friend sheet: the full width at Figma's ratio, `radius.xl`
 * corners and a 1/3 dp Lavender Light rim. `children` is the picture and whatever sits on it (the
 * event's tags); `notice` adds the `DataNotice` strip along the bottom edge.
 */
export function HeroImage({
  notice,
  style,
  children,
}: {
  notice?: string;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  return (
    <View style={[styles.hero, style]}>
      {children}
      {notice ? <DataNotice message={notice} style={styles.notice} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: {
    width: '100%',
    aspectRatio: HERO_RATIO,
    overflow: 'hidden',
    borderRadius: radius.xl,
    borderWidth: u(1 / 3),
    borderColor: colors.lavenderLight,
  },
  notice: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
