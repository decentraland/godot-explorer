import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { color, colors, space } from './tokens';

export type NameChatType = 'unclaimed' | 'claimed' | 'foundation';
export type NameChatSize = 'small' | 'big';

/** The sender line of a chat message: the name in the user's colour, then the `#tag` (unclaimed
 * name) or the verified seal (claimed), plus the Foundation logo. `big` goes with the 28 px message.
 * Figma NameChat: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1199-136
 */
export function NameChat({
  name,
  tag,
  type = 'unclaimed',
  size = 'small',
  nameColor = color.text.username,
  onPress,
}: {
  name: string;
  /** The `#1a2b` suffix of an unclaimed name. */
  tag?: string;
  type?: NameChatType;
  size?: NameChatSize;
  /** The user's colour; `text/username` when unknown. */
  nameColor?: string;
  /** Makes the name tappable (opens the sender's profile). */
  onPress?: () => void;
}) {
  const big = size === 'big';
  const variant = big ? 'NameChat/Big' : 'Badge/Date';
  return (
    <View style={[styles.row, big && styles.rowBig]}>
      <AppText
        variant={variant}
        style={{ color: nameColor }}
        numberOfLines={1}
        onPress={onPress}
      >
        {name}
      </AppText>
      {type === 'unclaimed' && !!tag && (
        <AppText variant={variant} style={styles.tag}>
          {tag}
        </AppText>
      )}
      {type !== 'unclaimed' && (
        <Icon name="nameVerified" size={big ? 18 : 10} />
      )}
      {type === 'foundation' && <Icon name="nameLogo" size={big ? 16 : 9} />}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: space['2xs'],
  },
  rowBig: { gap: space['10'] },
  tag: { color: colors.silver },
});
