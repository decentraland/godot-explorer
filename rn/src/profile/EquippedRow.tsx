import { ScrollView, StyleSheet, View } from 'react-native';
import { Icon, PillButton, ProfileCard, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { SlotIcon } from './SlotIcon';
import type { EquippedItem } from './types';

/** Horizontal strip of equipped wearables and emotes as Figma `Card-Profile` cards. */
export function EquippedRow({
  items,
  onPress,
  onRetry,
}: {
  onRetry?: () => void;
  items: EquippedItem[];
  onPress?: (item: EquippedItem) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      {onRetry && (
        <PillButton label={t('COMMON_TRY_AGAIN')} onPress={onRetry} />
      )}
      {items.map(item => (
        <ProfileCard
          key={item.id}
          type={item.isEmote ? 'emote' : 'wearable'}
          title={item.name}
          thumbnail={item.thumbnail}
          rarity={item.rarity}
          rarityLabel={item.rarity.toUpperCase()}
          badge={
            <SlotIcon
              category={item.isEmote ? 'emote' : item.category}
              rarity={item.rarity}
            />
          }
          art={
            item.isEmote ? (
              <View style={styles.silhouette}>
                <Icon
                  name="emotes"
                  size={40}
                  color="#0B0412"
                  strokeWidth={2.2}
                />
              </View>
            ) : undefined
          }
          onPress={onPress ? () => onPress(item) : undefined}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  silhouette: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: { gap: u(12) },
});
