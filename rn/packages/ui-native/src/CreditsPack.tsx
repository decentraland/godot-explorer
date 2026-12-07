import { Image, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Button } from './Button';
import { colors, radius, space } from './tokens';
import { u } from './scale';

const images = {
  small: require('../assets/credits-small.png'),
  medium: require('../assets/credits-medium.png'),
  large: require('../assets/credits-large.png'),
  chest: require('../assets/credits-chest.png'),
};

export type CreditsImageSize = keyof typeof images;

/** The coin art of a Credits pack. Small, Medium and Large are cropped in like the Credits screen;
 * Chest is the full image.
 * Figma Credits/Image: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1307-11
 */
export function CreditsImage({
  size,
  dimension = u(91.15),
}: {
  size: CreditsImageSize;
  /** Side of the square, in dp. */
  dimension?: number;
}) {
  return (
    <Image
      source={images[size]}
      style={{ width: dimension, height: dimension }}
      resizeMode="contain"
    />
  );
}

/** Credits shop pack: coin image, amount and the price button.
 * Figma Credits/Pack: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1307-12
 */
export function CreditsPack({
  amount,
  price,
  image,
  onPress,
}: {
  amount: string;
  /** The store's localized price, shown on the button. */
  price: string;
  image: CreditsImageSize;
  onPress: () => void;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.credits}>
        <CreditsImage size={image} />
        <AppText variant="Credits/Amount">{amount}</AppText>
      </View>
      <Button small label={price} onPress={onPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    height: u(106),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space['40'],
    borderRadius: radius['2xl'],
    backgroundColor: colors.black40,
  },
  credits: { flexDirection: 'row', alignItems: 'center', gap: space['18'] },
});
