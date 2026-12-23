import { core } from '../core';
import type { Place } from '../discover/api';
import { nameColor } from '../hud/chatModel';
import {
  friendPlace,
  socialSession,
  subscribeSocial,
  type SocialSession,
} from '../social';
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

/** The world's name out of its realm URL: `https://worlds/world/party.dcl.eth/` is `party`. */
const worldName = (realm: string) =>
  (realm.replace(/\/+$/, '').split('/').pop() ?? '').replace(
    /\.dcl\.eth$/i,
    '',
  );

/** Where the user stands: its name, and whether a `place` is that spot (same world, or same Genesis City place). */
type Here = { name?: string; is: (place: Place) => boolean };

async function whereIAm(): Promise<Here> {
  try {
    const scene = await core().currentScene();
    if (!scene.genesis) {
      return {
        name: scene.title || worldName(scene.realm),
        is: place =>
          place.world === true && sameRealm(place.realm, scene.realm),
      };
    }
    const here = await friendPlace({
      kind: 'genesis',
      x: scene.parcel.x,
      y: scene.parcel.y,
    });
    return {
      name: scene.title || here.title,
      is: place => !place.world && place.id === here.id,
    };
  } catch {
    return { is: () => false };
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

/** Everyone around, friends included: they all stand where the user does. */
async function nearbyPeople(session: SocialSession): Promise<Person[]> {
  const [players, here] = await Promise.all([session.nearby(), whereIAm()]);
  return players.map(p => toPerson(p, here.name));
}

async function social(): Promise<SocialData> {
  const session = live();
  const lists = await session.current();
  const [located, here] = await Promise.all([
    session.locate().catch(() => new Map()),
    whereIAm(),
  ]);
  const friends: Friend[] = await Promise.all(
    lists.friends.map(async profile => {
      const at = located.get(profile.address);
      const place = at ? await friendPlace(at) : undefined;
      const status: Friend['status'] =
        at || session.isOnline(profile.address) ? 'online' : 'offline';
      const sameScene = !!place && here.is(place);
      return {
        ...toPerson(
          profile,
          sameScene ? here.name ?? place.title : place?.title,
        ),
        status,
        ...(sameScene ? { samePlace: true } : {}),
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
  socialNearby: oneAtATime(async () => nearbyPeople(live())),
  subscribeSocial,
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
