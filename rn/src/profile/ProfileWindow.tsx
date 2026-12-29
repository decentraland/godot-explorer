import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { EmptyState, Spinner, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { ProfileLandscape } from './ProfileLandscape';
import type { PlayerControls } from './PlayerActions';
import type { Place } from '../discover/api';
import type { EquippedItem, Profile } from './types';

/**
 * The profile opened from the world: a window over the game, scrimmed 78% black as 1.x
 * `profile_container` did. Tapping outside closes it. The screen blur of 1.x needs a native blur
 * view (this app does not autolink Expo modules), so the scrim carries the darkening alone.
 */
export function ProfileWindow({
  profile,
  player,
  avatarVisible,
  avatarProfile = '',
  status,
  onRetry,
  onJump,
  onClose,
  onEdit,
  onCopyAddress,
  onEquippedPress,
  onRetryEquipped,
}: {
  profile: Profile | null;
  player?: PlayerControls;
  avatarVisible: boolean;
  /** Whose avatar the preview shows; empty is the player's own. */
  avatarProfile?: string;
  /** The profile asked for by address is still on its way, or it failed to load. */
  status?: 'loading' | 'error';
  onRetry?: () => void;
  onJump?: (place: Place) => void;
  onClose: () => void;
  /** Absent for someone else's profile. */
  onEdit?: () => void;
  onCopyAddress: () => void;
  onEquippedPress?: (item: EquippedItem) => void;
  onRetryEquipped?: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('PROFILE_CLOSE')}
        onPress={onClose}
        style={styles.scrim}
      />
      <View
        style={landscape ? styles.cardWide : styles.cardTall}
        pointerEvents="box-none"
      >
        {landscape && status === 'loading' ? (
          <ProfileLandscape
            profile={null}
            avatarProfile={avatarProfile}
            fullscreen
            avatarVisible={false}
            onClose={onClose}
            onCopyAddress={onCopyAddress}
          />
        ) : status ? (
          <View pointerEvents="box-none" style={styles.centered}>
            {status === 'loading' ? (
              <Spinner />
            ) : (
              <EmptyState
                icon="wifiOff"
                title={t('PROFILE_LOAD_FAILED')}
                actionLabel={t('COMMON_TRY_AGAIN')}
                onAction={onRetry}
              />
            )}
          </View>
        ) : (
          <ProfileLandscape
            key={profile?.address}
            profile={profile}
            onJump={onJump}
            fullscreen={landscape && !!avatarProfile}
            player={player}
            portrait={!landscape}
            avatarVisible={landscape && avatarVisible}
            avatarProfile={avatarProfile}
            onClose={onClose}
            onEdit={onEdit}
            onCopyAddress={onCopyAddress}
            onEquippedPress={onEquippedPress}
            onRetryEquipped={onRetryEquipped}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // 1.x: ColorRect over the whole screen with `Color(0, 0, 0, 0.784)`.
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0, 0, 0, 0.78)' },
  cardWide: { ...StyleSheet.absoluteFill },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center' },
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
