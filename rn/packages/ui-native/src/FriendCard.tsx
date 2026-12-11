import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { ProfilePicture } from './ProfilePicture';
import { colors, rarityColors, space } from './tokens';
import { u } from './scale';

/** Discover friends-rail card: the avatar in a white-ringed circle, the name and where they are.
 * Hugs its text up to 127.5 dp, never narrower than the avatar. The circle is a skeleton until the
 * picture loads; without `avatarUri` (or when it fails) it shows the name's initial.
 * Figma Friend/Card: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1404-81
 */
export function FriendCard({
  name,
  place,
  avatarUri,
  avatarBackdrop = rarityColors.unique.light,
  onPress,
}: {
  name: string;
  /** The experience they are in. */
  place?: string;
  avatarUri?: string;
  avatarBackdrop?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.ring}>
        <ProfilePicture
          uri={avatarUri}
          size={76}
          backdrop={avatarBackdrop}
          fallback={
            <AppText variant="heading" style={styles.initial}>
              {name.charAt(0).toUpperCase()}
            </AppText>
          }
        />
      </View>
      <View style={styles.text}>
        <AppText variant="Title/Card" numberOfLines={1} style={styles.center}>
          {name}
        </AppText>
        {place ? (
          <AppText variant="Caption2" numberOfLines={2} style={styles.center}>
            {place}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Figma Friend/Card: hugs its content between the avatar's width and 255 px.
  card: {
    minWidth: u(80),
    maxWidth: u(127.5),
    alignItems: 'center',
    gap: space.md,
  },
  ring: {
    width: u(80),
    height: u(80),
    borderRadius: u(40),
    borderWidth: u(2),
    borderColor: colors.white,
    overflow: 'hidden',
  },
  initial: { color: colors.purple450, fontSize: u(28) },
  text: { maxWidth: '100%', alignItems: 'center', gap: space['3xs'] },
  center: { textAlign: 'center' },
  pressed: { opacity: 0.85 },
});
