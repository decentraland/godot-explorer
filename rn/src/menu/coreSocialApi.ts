import { core } from '../core';
import type { Place } from '../discover/api';
import { nameColor } from '../hud/chatModel';
import { friendPlace, socialSession, type SocialSession } from '../social';
import type { SocialProfile } from '../social/profiles';
import { enterPlace } from '../world/enterPlace';
import { GuestError } from './coreNotificationsApi';
import type { Friend, MenuApi, Person, SocialData } from './types';

export function toPerson(profile: SocialProfile, place?: string): Person {
  const tag = profile.claimed ? '' : `#${profile.address.slice(-4)}`;
  return {
    address: profile.address,
    name: profile.name,
    claimed: profile.claimed,
    avatar: profile.picture,
    color: nameColor(`${profile.name}${tag}`),
    ...(place ? { place } : {}),
  };
}

function live(): SocialSession {
  const session = socialSession();
  if (!session) {
    throw new GuestError();
  }
  return session;
}

const sameRealm = (a: string, b: string) =>
  a.replace(/\/+$/, '').toLowerCase() === b.replace(/\/+$/, '').toLowerCase();

/** Whether `place` is where the user stands: the same world, or the same Genesis City place. */
async function isHere(): Promise<(place: Place) => boolean> {
  try {
    const scene = await core().currentScene();
    if (!scene.genesis) {
      return place =>
        place.world === true && sameRealm(place.realm, scene.realm);
    }
    const here = await friendPlace({
      kind: 'genesis',
      x: scene.parcel.x,
      y: scene.parcel.y,
    });
    return place => !place.world && place.id === here.id;
  } catch {
    return () => false;
  }
}

/**
 * One run at a time: the calls made during a run share a single run after it, so a burst of changes
 * costs two loads and their answers land in order.
 */
function oneAtATime<T>(run: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  let next: Promise<T> | null = null;
  const call = (): Promise<T> => {
    if (!running) {
      running = run().finally(() => {
        running = null;
      });
      return running;
    }
    next ??= running
      .catch(() => undefined)
      .then(() => {
        next = null;
        return call();
      });
    return next;
  };
  return call;
}

const nearbyPeople = async (session: SocialSession): Promise<Person[]> =>
  (await session.nearby()).map(p => toPerson(p));

async function social(): Promise<SocialData> {
  const session = live();
  const lists = await session.current();
  const [located, here] = await Promise.all([
    session.locate().catch(() => new Map()),
    isHere(),
  ]);
  const friends: Friend[] = await Promise.all(
    lists.friends.map(async profile => {
      const at = located.get(profile.address);
      const place = at ? await friendPlace(at) : undefined;
      const status: Friend['status'] =
        at || session.isOnline(profile.address) ? 'online' : 'offline';
      return {
        ...toPerson(profile, place?.title),
        status,
        ...(place && here(place) ? { samePlace: true } : {}),
      };
    }),
  );
  // Read last, so this never undoes a nearby-only refresh that landed while the friends loaded.
  const nearby = await nearbyPeople(session).catch(() => []);
  return {
    friends: [
      ...friends,
      ...lists.blocked.map(p => ({
        ...toPerson(p),
        status: 'blocked' as const,
      })),
    ],
    requests: [
      ...lists.received.map(r => ({
        ...toPerson(r.profile),
        direction: 'received' as const,
      })),
      ...lists.sent.map(r => ({
        ...toPerson(r.profile),
        direction: 'sent' as const,
      })),
    ],
    nearby,
  };
}

/** The friends part of the menu, from the signed-in account's social session. */
export const coreSocialApi: Pick<
  MenuApi,
  | 'social'
  | 'socialNearby'
  | 'subscribeSocial'
  | 'acceptRequest'
  | 'rejectRequest'
  | 'cancelRequest'
  | 'sendRequest'
  | 'unblock'
  | 'jumpToFriend'
> = {
  social: oneAtATime(social),
  socialNearby: oneAtATime(() => nearbyPeople(live())),
  subscribeSocial: listener =>
    socialSession()?.subscribe(listener) ?? (() => undefined),
  acceptRequest: address => live().accept(address),
  rejectRequest: address => live().reject(address),
  cancelRequest: address => live().cancel(address),
  sendRequest: address => live().sendRequest(address),
  unblock: address => live().unblock(address),
  jumpToFriend: async address => {
    const at = (await live().locate()).get(address.toLowerCase());
    if (!at) {
      throw new Error(`${address} is nowhere to jump to`);
    }
    enterPlace(await friendPlace(at));
  },
};
