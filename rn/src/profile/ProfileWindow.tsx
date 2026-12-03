import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { u } from '@dcl/ui-native';
import { ProfileLandscape } from './ProfileLandscape';
import type { EquippedItem, Profile } from './types';

/**
 * The profile opened from the world: a window over the game, scrimmed 78% black as 1.x
 * `profile_container` did. Tapping outside closes it. The screen blur of 1.x needs a native blur
 * view (this app does not autolink Expo modules), so the scrim carries the darkening alone.
 */
export function ProfileWindow({
  profile,
  avatarVisible,
  avatarProfile = '',
  onClose,
  onEdit,
  onCopyAddress,
  onEquippedPress,
}: {
  profile: Profile | null;
  avatarVisible: boolean;
  /** Whose avatar the preview shows; empty is the player's own. */
  avatarProfile?: string;
  onClose: () => void;
  /** Absent for someone else's profile. */
  onEdit?: () => void;
  onCopyAddress: () => void;
  onEquippedPress?: (item: EquippedItem) => void;
}) {
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable
        accessibilityRole="button"
        onPress={onClose}
        style={styles.scrim}
      />
      <View style={landscape ? styles.cardWide : styles.cardTall} pointerEvents="box-none">
        <ProfileLandscape
          profile={profile}
          fullscreen={false}
          avatarVisible={landscape && avatarVisible}
          avatarProfile={avatarProfile}
          onClose={onClose}
          onEdit={onEdit}
          onCopyAddress={onCopyAddress}
          onEquippedPress={onEquippedPress}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // 1.x: ColorRect over the whole screen with `Color(0, 0, 0, 0.784)`.
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0, 0, 0, 0.78)' },
  cardWide: { ...StyleSheet.absoluteFill },
  // 1.x hid the avatar in portrait (`hide_on_portrait`).
  cardTall: {
    position: 'absolute',
    top: u(40),
    bottom: u(40),
    left: u(16),
    right: u(16),
    borderRadius: u(16),
    overflow: 'hidden',
  },
});
