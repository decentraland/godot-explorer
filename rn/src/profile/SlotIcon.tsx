import { StyleSheet, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { rarityColors, u } from '@dcl/ui-native';
import type { Rarity } from '@dcl/ui-native';
import { CORNER_SHADOW, CORNER_TRIANGLE, slotIcon } from './slotIcons';

const SIZE = u(28);
/** 1.x `Wearables.RarityColor.BASE` (`#A09BA8`): neutral grey, where the DS uses the lavender card. */
const BASE_TINT = '#A09BA8';

/**
 * The slot badge of an equipped card, as 1.x drew it in `item_preview.tscn`: the corner triangle
 * tinted with the item's rarity (`texture_rect_triangle.self_modulate`) and the glyph inside it.
 */
export function SlotIcon({
  category,
  rarity = 'base',
}: {
  category?: string;
  rarity?: Rarity;
}) {
  const inner = slotIcon(category);
  if (!inner) {
    return null;
  }
  const tint = rarity === 'base' ? BASE_TINT : rarityColors[rarity].dark;
  return (
    <View style={styles.corner} pointerEvents="none">
      <SvgXml
        xml={`<svg viewBox="${CORNER_TRIANGLE.viewBox}" fill="${tint}">${CORNER_TRIANGLE.markup}</svg>`}
        width={SIZE}
        height={SIZE}
      />
      <View style={styles.shadow}>
        <SvgXml
          xml={`<svg viewBox="${CORNER_SHADOW.viewBox}">${CORNER_SHADOW.markup}</svg>`}
          width={SIZE * 0.42}
          height={SIZE * 0.42}
        />
      </View>
      <View style={styles.glyph}>
        <SvgXml
          xml={`<svg viewBox="0 0 40 40" fill="#FFFFFF">${inner}</svg>`}
          width={SIZE * 0.34}
          height={SIZE * 0.34}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  corner: { width: SIZE, height: SIZE },
  shadow: { position: 'absolute', top: 0, left: 0 },
  glyph: { position: 'absolute', top: u(4), left: u(4) },
});
