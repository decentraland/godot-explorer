import { StyleSheet, View } from 'react-native';
import {
  AppText,
  color,
  EmoteName,
  Icon,
  radius,
  Rarity,
  rarityColors,
  space,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { Emote } from './emotes';

/** Base emotes are not collectible: their name takes the Common colour. */
const rarityOf = (emote: Emote | null): Exclude<Rarity, 'base'> =>
  emote?.rarity && emote.rarity !== 'base' ? emote.rarity : 'common';

/** DS `Emote/Name` of the previewed emote under the avatar; "Equipped" replaces it right after an equip. */
export function EmoteChip({
  emote,
  equipped,
}: {
  emote: Emote | null;
  equipped: boolean;
}) {
  if (!equipped && !emote) {
    return <View style={styles.spacer} />;
  }
  const rarity = rarityOf(emote);
  return (
    <View
      style={styles.wrap}
      pointerEvents="none"
      accessibilityLiveRegion="polite"
    >
      {equipped ? (
        <View style={styles.chip}>
          <AppText
            variant="Caption1"
            style={{ color: rarityColors[rarity].light }}
          >
            {t('BACKPACK_EQUIPPED')}
          </AppText>
          <Icon name="check" size={13} color={rarityColors[rarity].light} />
        </View>
      ) : (
        // EmoteName aligns itself to the start: a hugging box centres it.
        <View>
          <EmoteName name={emote?.name ?? ''} rarity={rarity} />
        </View>
      )}
    </View>
  );
}

const HEIGHT = u(28);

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
});
