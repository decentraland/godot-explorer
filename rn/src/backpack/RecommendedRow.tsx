import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  AppText,
  Button,
  ItemCard,
  layout,
  rarityColors,
  space,
} from '@dcl/ui-native';
import { t } from '../i18n';
import {
  cardAction,
  ctaLabel,
  RECOMMENDED_COUNT,
  RecommendedItem,
  RecommendedKind,
} from './recommended';
import type { ShopController } from './useBackpack';

/** A slot's suggestions once it has shown: null while they load, [] when there are none. */
export function useRecommended(
  shop: ShopController | null,
  kind: RecommendedKind,
  category: string | null,
  shown: boolean,
): RecommendedItem[] | null {
  const [items, setItems] = useState<RecommendedItem[] | null>(null);
  const [asked, setAsked] = useState(false);
  if (shown && shop && !asked) {
    setAsked(true);
  }
  const load = shop?.load;
  useEffect(() => {
    if (!asked || !load) {
      return undefined;
    }
    let live = true;
    load(kind, category).then(next => live && setItems(next));
    return () => {
      live = false;
    };
  }, [asked, load, kind, category]);
  return items;
}

/** Figma `Premium-Assets`: three items on sale for credits, then the Shop / Get Credits button. */
export function RecommendedRow({
  shop,
  kind,
  items,
}: {
  shop: ShopController;
  kind: RecommendedKind;
  /** null while loading: placeholder cards keep the row's height. */
  items: RecommendedItem[] | null;
}) {
  const selected = items?.find(item => item.urn === shop.selected) ?? null;
  const cta = ctaLabel(shop.balance, selected?.price ?? null);
  return (
    <View style={styles.row}>
      <AppText variant="B2" style={styles.title}>
        {t('BACKPACK_RECOMMENDED_FOR_YOU')}
      </AppText>
      <View style={styles.cards}>
        {(items ?? Array.from({ length: RECOMMENDED_COUNT }, () => null)).map(
          (item, index) => (
            <View key={item?.urn ?? index} style={styles.cell}>
              {item ? (
                <ItemCard
                  label={item.name}
                  thumbnail={item.thumbnail}
                  rarity={item.rarity}
                  price={String(item.price)}
                  state={item === selected ? 'detail' : 'default'}
                  actionLabel={
                    cardAction(shop.balance, item.price) === 'detail'
                      ? t('BACKPACK_DETAIL')
                      : t('BACKPACK_GET_CREDITS')
                  }
                  onPress={() => shop.select(item, kind)}
                  onAction={() => shop.action(item)}
                />
              ) : (
                <ItemCard state="disabled" />
              )}
            </View>
          ),
        )}
      </View>
      <Button
        tone="outline"
        fullWidth
        label={
          cta === 'get_credits'
            ? t('BACKPACK_GET_CREDITS')
            : t('BACKPACK_GO_TO_SHOP')
        }
        onPress={() => shop.cta(kind)}
      />
    </View>
  );
}

/** Figma: 40 px under the player's cards (the grid's row gap is part of it), the title 43 px tall
 * with 8 px to the cards, and the button 32 px under them. */
const styles = StyleSheet.create({
  row: {
    paddingHorizontal: layout.gutter,
    paddingTop: space.md,
  },
  title: {
    color: rarityColors.legendary.light,
    textTransform: 'uppercase',
    paddingVertical: space['2xs'],
    marginBottom: space.xs,
  },
  cards: { flexDirection: 'row', gap: layout.gap, marginBottom: space.xl },
  cell: { flex: 1 },
});
