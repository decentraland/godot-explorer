import { Pressable, StyleSheet, View } from 'react-native';
import {
  AppText,
  colors,
  DiscoverCard,
  DiscoverCardSkeleton,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { Place } from './api';
import { mockArt } from './Thumb';
import type { Friend } from './types';

/** "Jump back in": the `Cards-Discovery` BackIn card. */
export function CompactRow({
  place,
  onPress,
}: {
  place: Place;
  onPress: () => void;
}) {
  return (
    <DiscoverCard
      type="backIn"
      title={place.title}
      image={place.image}
      art={mockArt(place.image)}
      onPress={onPress}
    />
  );
}

/** Round avatar in the Mythic Light ring; the engine thumbnail replaces the initial in wave 3. */
export function FriendAvatar({
  friend,
  size,
}: {
  friend: Friend;
  size: number;
}) {
  return (
    <View
      style={[
        styles.avatar,
        {
          width: u(size),
          height: u(size),
          borderRadius: u(size / 2),
          backgroundColor: friend.color,
        },
      ]}
    >
      <AppText variant={size >= 60 ? 'H1' : 'H4'} style={styles.initial}>
        {friend.name.charAt(0).toUpperCase()}
      </AppText>
    </View>
  );
}

export function FriendCard({
  friend,
  onPress,
}: {
  friend: Friend;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={friend.name}
      onPress={onPress}
      style={({ pressed }) => [styles.friend, pressed && styles.pressed]}
    >
      <FriendAvatar friend={friend} size={80} />
      <AppText variant="Title/Card" numberOfLines={1} style={styles.friendName}>
        {friend.name}
      </AppText>
      {friend.place ? (
        <AppText
          variant="Caption2"
          numberOfLines={2}
          style={styles.friendPlace}
        >
          {friend.place.title}
        </AppText>
      ) : null}
    </Pressable>
  );
}

/** Trailing skeleton card shown at the end of a rail while the next page loads. */
export function LoadMoreCard({ wide = false }: { wide?: boolean }) {
  return (
    <View accessibilityLabel={t('DISCOVER_LOAD_MORE')}>
      <PlaceSkeleton wide={wide} />
    </View>
  );
}

export function PlaceSkeleton({ wide = false }: { wide?: boolean }) {
  return <DiscoverCardSkeleton type={wide ? 'event' : 'place'} />;
}

const styles = StyleSheet.create({
  // Fixed height: one or two lines of place keep the rail the frame's 138 dp.
  friend: { width: u(127.5), height: u(138), alignItems: 'center' },
  avatar: {
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: { color: colors.purple450 },
  friendName: { marginTop: u(8), lineHeight: u(16) },
  friendPlace: { marginTop: u(2), textAlign: 'center' },
  pressed: { opacity: 0.85 },
});
