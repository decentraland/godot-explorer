import type { DetailType } from '@dcl/ui-native';
import { t } from '../i18n';
import type { DiscoverEvent, Place } from './api';
import { formatDuration, recurrenceKey } from './eventTime';
import { formatRate, formatUsers } from './format';

export type StatCell = {
  kind: 'users' | 'likes' | 'location' | 'recurrence' | 'duration';
  type: DetailType;
  text: string;
};

/**
 * Cells with data only, location first: users when someone is online, likes when above 0 %.
 * Three cells split the row in thirds; fewer sit at the two ends.
 */
export function placeStats(place: Place): {
  cells: StatCell[];
  layout: 'thirds' | 'ends';
} {
  const users: StatCell[] =
    place.users > 0
      ? [{ kind: 'users', type: 'players', text: formatUsers(place.users) }]
      : [];
  const likes: StatCell[] =
    place.likeRate !== null && place.likeRate > 0
      ? [{ kind: 'likes', type: 'likes', text: formatRate(place.likeRate) }]
      : [];
  const location: StatCell[] = place.location
    ? [
        {
          kind: 'location',
          type: place.world ? 'world' : 'coords',
          text: place.location,
        },
      ]
    : [];
  const cells = [...location, ...users, ...likes];
  return { cells, layout: cells.length === 3 ? 'thirds' : 'ends' };
}

/** Recurrence, duration and (when the event has one) the location, as in the event sheet's meta row. */
export function eventMeta(event: DiscoverEvent): StatCell[] {
  const duration =
    event.endsAt !== undefined
      ? formatDuration(event.endsAt - event.startsAt)
      : null;
  const cells: StatCell[] = [
    {
      kind: 'recurrence',
      type: 'date',
      text: t(recurrenceKey(event.recurrence)),
    },
  ];
  if (duration) {
    cells.push({ kind: 'duration', type: 'duration', text: duration });
  }
  const { location, world } = event.place;
  if (location) {
    cells.push({
      kind: 'location',
      type: world ? 'world' : 'coords',
      text: location,
    });
  }
  return cells;
}
