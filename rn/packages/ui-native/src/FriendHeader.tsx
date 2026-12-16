import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { AppText } from './AppText';
import { ProfilePicture } from './ProfilePicture';
import { colors, space } from './tokens';
import { u } from './scale';

/** The top of a friend's sheet: their ringed picture (the name's initial without one), the name and
 * the `#tag` in White 70, centred. Figma draws it in the friend sheet ("Friend": PFP + UserName), not
 * as a component.
 */
export function FriendHeader({
  name,
  tag,
  avatarUri,
  avatarBackdrop,
  style,
}: {
  name: string;
  tag?: string;
  avatarUri?: string;
  avatarBackdrop?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.row, style]}>
      <ProfilePicture
        uri={avatarUri}
        size={36}
        ring
        backdrop={avatarBackdrop}
        fallback={
          <AppText variant="H4" style={styles.initial}>
            {name.charAt(0).toUpperCase()}
          </AppText>
        }
      />
      <View style={styles.names}>
        <AppText variant="Account/Name" style={styles.name}>
          {name}
        </AppText>
        {tag ? (
          <AppText variant="Caption1" style={styles.tag}>
            {tag}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
  },
  initial: { color: colors.purple450 },
  names: { flexDirection: 'row', alignItems: 'baseline', gap: space['14'] },
  name: { fontSize: u(17) },
  tag: { color: colors.white70 },
});
