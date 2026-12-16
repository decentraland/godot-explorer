import { Platform } from 'react-native';
import { coreAddEmailApi } from '../addEmail/api';
import { core } from '../core';
import { hasNativeCore } from '../core/hasNativeCore';
import { Vote } from '../core/native';
import { nameColor } from '../hud/chatModel';
import { friendPlace, socialSession } from '../social';
import { getJson, ownedPlacesUrl, parsePlaces, Place } from './api';
import { isReminded, recallPlace, remember, setReminded } from './catalog';
import { FRIENDS } from './mockData';
import { toPlace } from './corePlace';
import type { DiscoverApi, Friend, Page, PlaceRail, VoteState } from './types';

const PAGE = 12;

const VOTES: Record<VoteState & string, Vote> = {
  like: Vote.Up,
  dislike: Vote.Down,
};

const voteState = (vote: Vote): VoteState =>
  vote === Vote.Up ? 'like' : vote === Vote.Down ? 'dislike' : null;

/** The friends who are somewhere right now, each with the place they are in. */
async function friendsSomewhere(): Promise<Friend[]> {
  const session = socialSession();
  if (!session) {
    return [];
  }
  const [{ friends }, located] = await Promise.all([
    session.current(),
    session.locate(),
  ]);
  return Promise.all(
    friends.flatMap(profile => {
      const at = located.get(profile.address);
      if (!at) {
        return [];
      }
      const tag = profile.claimed ? undefined : `#${profile.address.slice(-4)}`;
      return [
        friendPlace(at).then(place => ({
          address: profile.address,
          name: profile.name,
          picture: profile.picture,
          ...(tag ? { tag } : {}),
          color: nameColor(`${profile.name}${tag ?? ''}`),
          place,
        })),
      ];
    }),
  );
}

const pageOf = (items: Place[]): Page<Place> => ({
  items,
  hasMore: items.length >= PAGE,
});

/** What needs the user's identity goes through the core; public listings stay with `base`. */
export function createCoreDiscoverApi(base: DiscoverApi): DiscoverApi {
  const favorites = async (offset: number, search?: string) => {
    const found = (await core().favoritePlaces(offset, PAGE, search)).map(
      toPlace,
    );
    remember({ places: found });
    return found;
  };
  const isWorld = (id: string) => recallPlace(id)?.world === true;
  const mine = async (offset: number) => {
    const address = core().address();
    if (!address) {
      return { items: [], hasMore: false };
    }
    const found = parsePlaces(
      await getJson(
        ownedPlacesUrl(address, offset, PAGE, Platform.OS === 'ios'),
        (...args) => fetch(...args),
      ),
    );
    remember({ places: found });
    return pageOf(found);
  };

  return {
    ...base,
    // Without the engine the core has no identity to sign with: mock friends.
    friends: async () => {
      const friends = hasNativeCore() ? await friendsSomewhere() : FRIENDS;
      remember({ friends });
      return friends;
    },
    needsEmail: coreAddEmailApi.needsEmail,
    friend: async address =>
      hasNativeCore()
        ? base.friend(address)
        : FRIENDS.find(f => f.address === address) ?? null,
    places: async (rail: PlaceRail, offset) =>
      rail === 'favorites'
        ? pageOf(await favorites(offset))
        : rail === 'mine'
        ? mine(offset)
        : base.places(rail, offset),
    search: async query => {
      const results = await base.search(query);
      return {
        ...results,
        favorites: await favorites(0, query.trim()).catch(() => []),
      };
    },
    placeDetail: async id => {
      const detail = await base.placeDetail(id);
      const state = await core()
        .placeUserState(id, detail.place.world === true)
        .catch(() => undefined);
      return state
        ? { ...detail, favorite: state.favorite, vote: voteState(state.vote) }
        : detail;
    },
    setFavorite: (placeId, on) =>
      core().setFavorite(placeId, on, isWorld(placeId)),
    setVote: (placeId, vote) =>
      core().vote(placeId, vote ? VOTES[vote] : Vote.None, isWorld(placeId)),
    // As 1.x: the events service says whether the signed user has a reminder; the session's memory
    // answers when the service cannot.
    eventDetail: async id => ({
      ...(await base.eventDetail(id)),
      reminder: await core()
        .eventAttending(id)
        .then(attending => {
          setReminded(id, attending);
          return attending;
        })
        .catch(() => isReminded(id)),
    }),
    setReminder: (eventId, on) => core().setEventReminder(eventId, on),
  };
}
