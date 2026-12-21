import { StyleSheet, View } from 'react-native';
import {
  DISCOVER_CARD,
  DiscoverCard,
  EventBadge,
  EventTimeTag,
  space,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { DiscoverEvent, Place } from './api';
import { eventBadge, eventTime } from './eventTags';
import { placeStats } from './stats';
import { mockArt } from './Thumb';
import { thumbnail } from './thumbs';

const PLACE_W = DISCOVER_CARD.place.width;

export function PlaceCard({
  place,
  onPress,
  width = PLACE_W,
}: {
  place: Place;
  onPress: () => void;
  width?: number;
}) {
  const { cells } = placeStats(place);
  return (
    <DiscoverCard
      type="place"
      title={place.title}
      image={thumbnail(
        place.image.startsWith('mock:') ? '' : place.image,
        width,
        DISCOVER_CARD.place.image,
      )}
      fallbackImage={place.image}
      art={mockArt(place.image)}
      users={cells.find(cell => cell.kind === 'users')?.text}
      likeRate={cells.find(cell => cell.kind === 'likes')?.text}
      onPress={onPress}
      style={{ width: u(width) }}
    />
  );
}

/** LIVE + attendees, or the time pill, plus Trending, or Featured when it is not trending. */
export function EventBadges({
  event,
  now,
  showFeatured = false,
  inline = false,
}: {
  event: DiscoverEvent;
  now: number;
  showFeatured?: boolean;
  /** Laid out by the parent (the card's tag row) instead of pinned over the image. */
  inline?: boolean;
}) {
  const badge = eventBadge(event, showFeatured && !!event.featured);
  return (
    <View
      style={[styles.badgeRow, !inline && styles.badges]}
      pointerEvents="none"
    >
      <EventTimeTag {...eventTime(event, now)} />
      {badge && <EventBadge {...badge} />}
    </View>
  );
}

export function EventCard({
  event,
  now,
  onPress,
}: {
  event: DiscoverEvent;
  now: number;
  onPress: () => void;
}) {
  return (
    <DiscoverCard
      type="event"
      title={event.title}
      image={thumbnail(
        event.image.startsWith('mock:') ? '' : event.image,
        DISCOVER_CARD.event.width,
        DISCOVER_CARD.event.image,
      )}
      fallbackImage={event.image}
      art={mockArt(event.image)}
      byLabel={t('COMMON_BY')}
      creator={event.creator}
      tags={<EventBadges event={event} now={now} showFeatured inline />}
      onPress={onPress}
    />
  );
}

const styles = StyleSheet.create({
  badgeRow: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  badges: {
    position: 'absolute',
    top: space.md,
    left: space.md,
    right: space.md,
  },
});
