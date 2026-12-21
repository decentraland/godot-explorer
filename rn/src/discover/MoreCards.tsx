import { ComponentProps } from 'react';
import { View } from 'react-native';
import {
  DISCOVER_CARD,
  DiscoverCard,
  DiscoverCardSkeleton,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { Place } from './api';
import { mockArt } from './Thumb';
import { thumbnail } from './thumbs';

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
