import { StyleSheet, View } from 'react-native';
import {
  alpha,
  AppText,
  color,
  colors,
  Icon,
  radius,
  space,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import type { Tip } from './loadingModel';

/** The loading screen's `Tips` card: the tip's menu icon and its text. */
export function TipCard({ tip }: { tip: Tip }) {
  return (
    <View style={styles.card}>
      <Icon name={tip.icon} size={22} color={colors.lavenderLight} />
      <AppText variant="B3" style={styles.text}>
        {t(tip.key)}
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
