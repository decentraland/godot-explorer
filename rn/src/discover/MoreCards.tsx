import { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  AppText,
  colors,
  DISCOVER_CARD,
  DiscoverCard,
  DiscoverCardSkeleton,
  ProfilePicture,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { Place } from './api';
import { mockArt } from './Thumb';
import { thumbnail } from './thumbs';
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
      image={thumbnail(
        place.image,
        DISCOVER_CARD.backIn.image,
        DISCOVER_CARD.backIn.image,
      )}
      fallbackImage={place.image}
      art={mockArt(place.image)}
      onPress={onPress}
    />
  );
}

/** Round avatar on the friend's pastel backdrop, as in the rail card. */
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
        styles.ring,
        { width: u(size), height: u(size), borderRadius: u(size / 2) },
      ]}
    >
      <ProfilePicture
        uri={friend.picture}
        size={size - 4}
        backdrop={friend.color}
        fallback={
          <AppText variant={size >= 60 ? 'H1' : 'H4'} style={styles.initial}>
            {friend.name.charAt(0).toUpperCase()}
          </AppText>
        }
      />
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
  ring: { borderWidth: u(2), borderColor: colors.white, overflow: 'hidden' },
  initial: { color: colors.purple450 },
});
