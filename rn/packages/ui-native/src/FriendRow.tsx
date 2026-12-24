import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Button } from './Button';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { ProfilePicture } from './ProfilePicture';
import { Skeleton } from './Skeleton';
import {
  alpha,
  border,
  color,
  colors,
  radius,
  rarityColors,
  space,
} from './tokens';
import { u } from './scale';

export type FriendAction =
  | { kind: 'jumpIn'; label: string; onPress: () => void; disabled?: boolean }
  | { kind: 'addFriend'; label: string; onPress: () => void }
  | { kind: 'unblock'; label: string; onPress: () => void }
  /** The friend request you sent and they have not answered yet. */
  | { kind: 'pending'; label: string; onPress: () => void }
  | {
      kind: 'request';
      acceptLabel: string;
      declineLabel: string;
      onAccept: () => void;
      onDecline: () => void;
      /** Draws that button's pressed state without a touch. */
      pressed?: 'accept' | 'decline';
    }
  | { kind: 'cancel'; label: string; onPress: () => void };

/** Friends list row: avatar, name (+ verified), place and one action. `offline` dims the avatar,
 * `blocked` draws the red ring. The picture is a skeleton until it loads and the backdrop disc
 * without one.
 * Figma List/Friend: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1086-184
 */
export function FriendRow({
  name,
  place,
  avatarUri,
  avatarBackdrop = colors.exoticTint,
  nameColor = color.text.primary,
  verified = false,
  offline = false,
  blocked = false,
  action,
  onPress,
}: {
  name: string;
  place?: string;
  avatarUri?: string;
  avatarBackdrop?: string;
  /** The player's own name colour. */
  nameColor?: string;
  verified?: boolean;
  offline?: boolean;
  blocked?: boolean;
  action?: FriendAction;
  /** Opens the player's profile; absent leaves the row inert. */
  onPress?: () => void;
}) {
  const Player = onPress ? Pressable : View;
  return (
    <View style={styles.row}>
      <Player
        style={styles.player}
        {...(onPress
          ? { onPress, accessibilityRole: 'button', accessibilityLabel: name }
          : {})}
      >
        <View style={styles.avatar}>
          <ProfilePicture uri={avatarUri} size={27} backdrop={avatarBackdrop} />
          {offline && <View style={styles.offline} />}
          {blocked && (
            <View style={styles.blocked}>
              <View style={styles.slash} />
            </View>
          )}
        </View>
        <View style={styles.text}>
          <View style={styles.name}>
            <AppText
              variant="B4"
              style={[styles.nameText, { color: nameColor }]}
              numberOfLines={1}
            >
              {name}
            </AppText>
            {verified && <Icon name="nameVerified" size={12} />}
          </View>
          {!!place && (
            <AppText variant="Caption3" style={styles.place} numberOfLines={1}>
              {place}
            </AppText>
          )}
        </View>
      </Player>
      {action?.kind === 'jumpIn' && (
        <IconButton
          icon="jumpIn"
          variant="primary"
          disabled={action.disabled}
          accessibilityLabel={action.label}
          onPress={action.onPress}
        />
      )}
      {action?.kind === 'addFriend' && (
        <Button
          small
          minWidth={ACTION_WIDTH}
          label={action.label}
          icon="menuAddFriend"
          onPress={action.onPress}
        />
      )}
      {action?.kind === 'unblock' && (
        <Button
          small
          tone="outline"
          label={action.label}
          onPress={action.onPress}
        />
      )}
      {action?.kind === 'cancel' && (
        <IconButton
          icon="close"
          variant="outline"
          accentColor={colors.ruby}
          accessibilityLabel={action.label}
          onPress={action.onPress}
        />
      )}
      {action?.kind === 'pending' && (
        <Button
          small
          minWidth={ACTION_WIDTH}
          tone="secondary"
          label={action.label}
          icon="menuPending"
          onPress={action.onPress}
        />
      )}
      {action?.kind === 'request' && (
        <View style={styles.actions}>
          <IconButton
            icon="check"
            variant="outline"
            accentColor={rarityColors.rare.light}
            pressed={action.pressed === 'accept'}
            accessibilityLabel={action.acceptLabel}
            onPress={action.onAccept}
          />
          <IconButton
            icon="close"
            variant="outline"
            accentColor={colors.ruby}
            pressed={action.pressed === 'decline'}
            accessibilityLabel={action.declineLabel}
            onPress={action.onDecline}
          />
        </View>
      )}
    </View>
  );
}

/** A `FriendRow` while the list loads: the avatar disc and the name and place lines, in the row's
 * box. Not in Figma yet; built from `Skeleton`, like `DiscoverCardSkeleton`. */
export function FriendRowSkeleton() {
  return (
    <View style={styles.row}>
      <View style={styles.player}>
        <Skeleton width={AVATAR} height={AVATAR_SIZE} radius={radius.pill} />
        <View style={styles.skeletonText}>
          <Skeleton width={u(70)} height={12} />
          <Skeleton width={u(50)} height={9} />
        </View>
      </View>
    </View>
  );
}

// Figma's ADD FRIEND is 213 px wide; PENDING matches it. A longer translation grows the button.
const ACTION_WIDTH = u(106.5);
const AVATAR_SIZE = 30;
const AVATAR = u(AVATAR_SIZE);
// Figma's `Offline` disc: 42.857 px centred on the 60 px avatar box, so the picture's edge stays undimmed.
const OFFLINE = u(21.43);

const styles = StyleSheet.create({
  // Figma fixes the row at 100 px; the 60 px avatar and 54 px buttons are centred in it.
  row: {
    height: u(50),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  player: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    flexShrink: 1,
  },
  avatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: AVATAR / 2,
    borderWidth: border.thin,
    borderColor: colors.white50,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  offline: {
    position: 'absolute',
    width: OFFLINE,
    height: OFFLINE,
    borderRadius: OFFLINE / 2,
    backgroundColor: alpha['black-60'],
  },
  blocked: {
    ...StyleSheet.absoluteFill,
    borderRadius: AVATAR / 2,
    borderWidth: u(1.6),
    borderColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slash: {
    width: u(27),
    height: u(1.6),
    backgroundColor: colors.danger,
    transform: [{ rotate: '45deg' }],
  },
  text: { gap: space['2'], flexShrink: 1 },
  skeletonText: { gap: space.xs },
  name: { flexDirection: 'row', alignItems: 'center', gap: space['2xs'] },
  nameText: { flexShrink: 1 },
  place: { color: color.text.secondary },
  actions: { flexDirection: 'row', gap: space.lg },
});
