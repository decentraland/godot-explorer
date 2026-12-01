import { StyleSheet, View } from 'react-native';
import {
  AppText,
  color,
  Icon,
  radius,
  rarityColors,
  space,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';

/** Figma `Emote toast`: name of the previewed emote over the avatar; "Equipped" replaces it right after an equip. */
export function EmoteChip({
  name,
  equipped,
}: {
  name: string | null;
  equipped: boolean;
}) {
  if (!equipped && !name) {
    return <View style={styles.spacer} />;
  }
  return (
    <View style={styles.wrap} pointerEvents="none">
      <View style={styles.chip} accessibilityLiveRegion="polite">
        <AppText variant="Caption1" style={styles.text}>
          {equipped ? t('BACKPACK_EQUIPPED') : name}
        </AppText>
        {equipped && <Icon name="check" size={13} color={TEXT} />}
      </View>
    </View>
  );
}

const HEIGHT = u(28);
const TEXT = rarityColors.legendary.light;

const styles = StyleSheet.create({
  spacer: { height: HEIGHT },
  wrap: { alignItems: 'center' },
  chip: {
    height: HEIGHT,
    paddingHorizontal: space.md,
    borderRadius: radius.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: color.surface['overlay-pressed'],
  },
  text: { color: TEXT },
});
