import type { EventTimeKind } from '@dcl/ui-native';
import { t } from '../i18n';
import type { DiscoverEvent } from './api';
import { startsIn, startsInKind } from './format';

/** The time tag of an event: LIVE, or how long until it starts. The events service gives no count of
 * the users at a live event (`total_attendees` counts reminders), so none is shown. */
export function eventTime(
  event: DiscoverEvent,
  now: number,
): { kind: EventTimeKind; label: string; players?: number } {
  return event.live
    ? { kind: 'live', label: t('DISCOVER_LIVE') }
    : {
        kind: startsInKind(event.startsAt, now),
        label: startsIn(event.startsAt, now),
      };
}

/** The highlight tag of an event. Trending wins over Featured, live or not, so the card and the
 * modal opened from it show the same one. */
export function eventBadge(
  event: DiscoverEvent,
  featured: boolean,
): { type: 'trending' | 'featured'; label: string } | null {
  if (event.trending) {
    return { type: 'trending', label: t('DISCOVER_TRENDING') };
  }
  return featured ? { type: 'featured', label: t('EVENT_FEATURED') } : null;
}
