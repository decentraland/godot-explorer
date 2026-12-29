import { StyleSheet } from 'react-native';
import { ItemCard, layout, space, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { Emote, emoteIdOf } from './emotes';
import { ScrollRow } from './ScrollRow';

/** `Cards-Wearables` is drawn at 96 dp; the wheel scales it to 56. */
const CARD = 96;
const SLOT = 56;

/**
 * The eight equipped emote slots: a row above the sheet in portrait, above the grid (with a
 * fade) in landscape: `Cards-Wearables` at 112 px, the selected one with the wheel's orange
 * ring, the equipped state right after an equip.
 */
export function EmoteSlots({
  slots,
  emotes,
  selected,
  flash = false,
  fade = false,
  onSelect,
}: {
  slots: string[];
  emotes: Emote[];
  selected: number | null;
  flash?: boolean;
  fade?: boolean;
  onSelect: (slot: number) => void;
}) {
  const tiles = slots.map((urn, index) => {
    const id = urn ? emoteIdOf(urn) : '';
    const emote = id
      ? emotes.find(entry => entry.id === id) ?? { id, urn, name: id }
      : undefined;
    const on = selected === index;
    return (
      <ItemCard
        key={index}
        label={t('BACKPACK_EMOTE_SLOT', { number: index + 1 })}
        thumbnail={emote?.thumbnail}
        empty={!emote}
        state={on ? (flash ? 'equipped' : 'selected') : 'default'}
        scale={SLOT / CARD}
        onPress={() => onSelect(index)}
        style={styles.slot}
      />
    );
  });
  return (
    <ScrollRow fade={fade} contentStyle={styles.row}>
      {tiles}
    </ScrollRow>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: layout.gutter,
    gap: space.md,
    paddingVertical: space.xs,
  },
  slot: { width: u(SLOT) },
});
