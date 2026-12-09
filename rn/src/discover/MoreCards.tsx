import { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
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

export type SkeletonType = ComponentProps<typeof DiscoverCardSkeleton>['type'];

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

/** Trailing skeleton card shown at the end of a rail while the next page loads. */
export function LoadMoreCard({ type }: { type: SkeletonType }) {
  return (
    <View accessibilityLabel={t('DISCOVER_LOAD_MORE')}>
      <DiscoverCardSkeleton type={type} />
    </View>
  );
}

export function PlaceSkeleton({ wide = false }: { wide?: boolean }) {
  return <DiscoverCardSkeleton type={wide ? 'event' : 'place'} />;
}

const styles = StyleSheet.create({
  avatar: {
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initial: { color: colors.purple450 },
});
