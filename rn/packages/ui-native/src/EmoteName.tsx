import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { color, radius, Rarity, rarityColors, space } from './tokens';
import { u } from './scale';

export const EMOTE_NAME_MAX = 24;

/** The name of the selected emote in its rarity's light colour. Longer than 24 characters, it is
 * cut there with an ellipsis. There is no design for an emote without rarity.
 * Figma Emote/Name: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1262-175
 */
export function EmoteName({
  name,
  rarity,
}: {
  name: string;
  rarity: Exclude<Rarity, 'base'>;
}) {
  const chars = Array.from(name);
  const text =
    chars.length > EMOTE_NAME_MAX
      ? `${chars.slice(0, EMOTE_NAME_MAX).join('')}…`
      : name;
  return (
    <View style={styles.pill}>
      <AppText
        variant="Caption1"
        numberOfLines={1}
        style={{ color: rarityColors[rarity].light }}
      >
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    height: u(28),
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.lg,
    backgroundColor: color.surface['overlay-pressed'],
  },
});
