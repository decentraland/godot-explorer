import { View } from 'react-native';
import { ItemCard } from '@dcl/ui-native';
import { t } from '../i18n';
import { emoteStrip } from './emoteLogic';
import { Emote } from './emotes';
import { EmptyBlock } from './GridStates';
import { ItemGrid } from './ItemGrid';
import type { EmptyCopy } from './platformPolicy';
import { RecommendedRow, useRecommended } from './RecommendedRow';
import type { ShopController } from './useBackpack';

/** Grid of emotes; tile strips follow the selected slot (UNEQUIP / check / EQUIP). */
export function EmotesGrid({
  emotes,
  slots,
  selected,
  pending,
  columns,
  bottomInset,
  copy,
  onPress,
  onMarketplace,
  shop = null,
  shown = true,
}: {
  emotes: Emote[];
  slots: string[];
  selected: number | null;
  pending: string | null;
  columns?: number;
  bottomInset?: number;
  copy: EmptyCopy;
  onPress: (emote: Emote) => void;
  onMarketplace: () => void;
  /** iOS: the "Recommended for you" row under the emotes; null for none. */
  shop?: ShopController | null;
  shown?: boolean;
}) {
  const suggestions = useRecommended(shop, 'emotes', null, shown);
  const row =
    shop && suggestions?.length !== 0 ? (
      <RecommendedRow shop={shop} kind="emotes" items={suggestions} />
    ) : null;
  return (
    <ItemGrid
      items={emotes}
      keyOf={emote => emote.id}
      columns={columns}
      bottomInset={bottomInset}
      footer={row}
      empty={
        row ? undefined : (
          <EmptyBlock icon="emotes" copy={copy} onMarketplace={onMarketplace} />
        )
      }
      renderItem={emote => {
        const strip = emoteStrip(emote.id, slots, selected, pending);
        return (
          <View>
            <ItemCard
              label={emote.name}
              rarity={emote.rarity}
              thumbnail={emote.thumbnail}
              state={
                strip === 'unequip'
                  ? 'unequip'
                  : strip === 'equip'
                  ? 'equip'
                  : strip === 'check'
                  ? 'equipped'
                  : 'default'
              }
              actionLabel={
                strip === 'unequip'
                  ? t('BACKPACK_UNEQUIP')
                  : strip === 'equip'
                  ? t('BACKPACK_EQUIP')
                  : undefined
              }
              onPress={() => onPress(emote)}
            />
          </View>
        );
      }}
    />
  );
}
