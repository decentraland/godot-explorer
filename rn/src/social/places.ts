import {
  getJson,
  mainRealm,
  parsePlaces,
  placesApi,
  worldRealm,
  type Place,
} from '../discover/api';
import type { FriendLocation } from './locations';
import { timed } from './http';

const keyOf = (at: FriendLocation) =>
  at.kind === 'genesis' ? `${at.x},${at.y}` : `world:${at.name.toLowerCase()}`;

/** What Jump In needs when the places service does not list the spot. */
function bare(at: FriendLocation): Place {
  const common = { creator: '', image: '', users: 0, likeRate: null };
  return at.kind === 'genesis'
    ? {
        ...common,
        id: `parcel:${at.x},${at.y}`,
        title: `${at.x}, ${at.y}`,
        location: `${at.x},${at.y}`,
        realm: mainRealm(),
        x: at.x,
        y: at.y,
      }
    : {
        ...common,
        id: `world:${at.name}`,
        title: at.name.replace(/\.dcl\.eth$/i, ''),
        location: at.name,
        realm: worldRealm(at.name),
        x: 0,
        y: 0,
        world: true,
      };
}

/** The place the places service lists at `at`, if it lists one. */
export async function listedPlace(
  at: FriendLocation,
  fetchImpl: typeof fetch = timed(),
): Promise<Place | undefined> {
  const query =
    at.kind === 'genesis'
      ? `positions=${at.x},${at.y}`
      : `names=${encodeURIComponent(at.name)}&only_worlds=true`;
  return parsePlaces(
    await getJson(`${placesApi()}?${query}&limit=1`, fetchImpl),
  )[0];
}

/** The place at each friend's location, looked up once per spot for the life of the session. */
export function createFriendPlaces(fetchImpl: typeof fetch = timed()) {
  const cache = new Map<string, Promise<Place>>();

  const lookup = async (at: FriendLocation): Promise<Place> => {
    const found = await listedPlace(at, fetchImpl);
    // A Genesis place starts at its base parcel; the friend may stand elsewhere in it.
    return found && at.kind === 'genesis'
      ? { ...found, x: at.x, y: at.y }
      : found ?? bare(at);
  };

  return (at: FriendLocation): Promise<Place> => {
    const key = keyOf(at);
    let place = cache.get(key);
    if (!place) {
      place = lookup(at).catch(() => {
        cache.delete(key);
        return bare(at);
      });
      cache.set(key, place);
    }
    return place;
  };
}
