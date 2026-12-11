import { useCallback, useEffect, useState } from 'react';
import { useNav } from '../app/NavProvider';
import { useToast } from '@dcl/ui-native';
import { t } from '../i18n';
import { syncEventReminder } from '../notifications/push';
import { maybeAskForReview } from '../notifications/review';
import { enterPlaceChecked } from '../modals/destination';
import { closeMenu } from '../menu/drawerState';
import { setOrientation } from '../platform/orientation';
import { Place } from './api';
import { useApi } from './ApiContext';
import { eventJumpLink } from './eventTime';
import { recordPlayed } from './history';
import type { EventDetail, Friend, PlaceDetail, VoteState } from './types';

/** Enters the world at `place` from a sheet route (the Discover tab gets the same via its onJumpIn
 * prop). Resolves whether the player went. */
export function useJumpIn(): (place: Place) => Promise<boolean> {
  const { push, pop, state } = useNav();
  const toast = useToast();
  // Opened from Discover inside the world: teleport there instead of stacking a second world.
  const inWorld = state.stack.some(route => route.name === 'world');
  return useCallback(
    place =>
      enterPlaceChecked(place)
        .then(entered => {
          if (entered) {
            recordPlayed(place);
            if (inWorld) {
              pop();
              closeMenu();
              setOrientation('landscape');
            } else {
              push({ name: 'world', params: { place } });
            }
          }
          return entered;
        })
        .catch(() => {
          toast(t('DISCOVER_ACTION_FAILED'));
          return false;
        }),
    [push, pop, inWorld, toast],
  );
}

const favoriteListeners = new Set<() => void>();

/** Called after a sheet saved a favorite, so the Favorites rail can reload. */
export function onFavoritesChanged(listener: () => void): () => void {
  favoriteListeners.add(listener);
  return () => favoriteListeners.delete(listener);
}

/** Loads one item; `failed` once the api rejects so the sheet can close instead of spinning. */
function useLoaded<T>(load: () => Promise<T>, deps: unknown[]) {
  const [value, setValue] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    load()
      .then(result => !cancelled && setValue(result))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { value, setValue, failed };
}

/** `placeId` undefined (a friend's place not known yet) loads nothing until it is. */
export function usePlaceDetail(placeId: string | undefined) {
  const api = useApi();
  const { value, setValue, failed } = useLoaded<PlaceDetail>(
    () => (placeId ? api.placeDetail(placeId) : new Promise(() => {})),
    [api, placeId],
  );

  const toast = useToast();
  // Optimistic: apply, then put the previous state back if the service refuses.
  const update = useCallback(
    (patch: Partial<PlaceDetail>, save: () => Promise<void>) => {
      if (!value) {
        return;
      }
      setValue({ ...value, ...patch });
      save().catch(() => {
        setValue(value);
        toast(t('DISCOVER_ACTION_FAILED'));
      });
    },
    [value, setValue, toast],
  );
  const setFavorite = useCallback(
    (on: boolean) =>
      update({ favorite: on }, () =>
        api.setFavorite(placeId!, on).then(() => {
          favoriteListeners.forEach(listener => listener());
          if (on) {
            maybeAskForReview('place_favorited').catch(() => {});
          }
        }),
      ),
    [api, placeId, update],
  );
  const setVote = useCallback(
    (vote: VoteState) =>
      update({ vote }, () =>
        api.setVote(placeId!, vote).then(() => {
          if (vote === 'like') {
            maybeAskForReview('place_upvoted').catch(() => {});
          }
        }),
      ),
    [api, placeId, update],
  );
  return { detail: value, failed, setFavorite, setVote };
}

export function useEventDetail(eventId: string) {
  const api = useApi();
  const { value, setValue, failed } = useLoaded<EventDetail>(
    () => api.eventDetail(eventId),
    [api, eventId],
  );
  const toast = useToast();
  const setReminder = useCallback(
    (on: boolean) => {
      if (!value) {
        return;
      }
      setValue({ ...value, reminder: on });
      api
        .setReminder(eventId, on)
        .then(() =>
          syncEventReminder(value.event, on, eventJumpLink(eventId)).catch(
            () => {},
          ),
        )
        .catch(() => {
          setValue(value);
          toast(t('DISCOVER_ACTION_FAILED'));
        });
    },
    [api, eventId, value, setValue, toast],
  );
  return { detail: value, failed, setReminder };
}

export function useFriendDetail(address: string) {
  const api = useApi();
  const friend = useLoaded<Friend | null>(
    () => api.friend(address),
    [api, address],
  );
  const place = usePlaceDetail(friend.value?.place?.id);
  return {
    friend: friend.value,
    downloadMb: place.detail?.downloadMb ?? null,
    // Undefined until the place detail lands: a vote before it would be dropped.
    vote: place.detail ? place.detail.vote : undefined,
    setVote: place.setVote,
    failed: friend.failed,
  };
}
