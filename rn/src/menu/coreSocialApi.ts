import { core } from '../core';
import type { Place } from '../discover/api';
import { nameColor } from '../hud/chatModel';
import {
  friendPlace,
  socialSession,
  subscribeSocial,
  type SocialSession,
} from '../social';
import type { FriendLocation } from '../social/locations';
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
type Here = {
  name?: string;
  genesis: boolean;
  is: (place: Place) => boolean;
};

async function whereIAm(): Promise<Here> {
  try {
    const scene = await core().currentScene();
    if (!scene.genesis) {
      return {
        name: scene.title || worldName(scene.realm),
        genesis: false,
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
      genesis: true,
      is: place => !place.world && place.id === here.id,
    };
  } catch {
    return { genesis: false, is: () => false };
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

/** The name of a spot, the scene's own name when it is the one the user stands in. */
async function placeName(at: FriendLocation, here: Here) {
  const place = await friendPlace(at);
  const sameScene = here.is(place);
  return {
    sameScene,
    name: sameScene ? here.name ?? place.title : place.title,
  };
}

/**
 * Everyone around, friends included. A world's comms hold only its own players, so they stand where
 * the user does; in Genesis City the island spans many scenes, so a player's place is the one the
 * peers list gives, and nobody it does not list shows none rather than the user's.
 */
async function nearbyPeople(
  session: SocialSession,
  known?: { here: Here; located: Map<string, FriendLocation> },
): Promise<Person[]> {
  const [players, here] = await Promise.all([
    session.nearby(),
    known?.here ?? whereIAm(),
  ]);
  if (!here.genesis) {
    return players.map(p => toPerson(p, here.name));
  }
  const located =
    known?.located ??
    (await session
      .locate(players.map(p => p.address))
      .catch(() => new Map<string, FriendLocation>()));
  return Promise.all(
    players.map(async p => {
      const at = located.get(p.address);
      return toPerson(p, at && (await placeName(at, here)).name);
    }),
  );
}

async function social(): Promise<SocialData> {
  const session = live();
  const lists = await session.current();
  const around = await session.nearby().catch(() => []);
  const [located, here] = await Promise.all([
    session
      .locate(around.map(p => p.address))
      .catch(() => new Map<string, FriendLocation>()),
    whereIAm(),
  ]);
  const friends: Friend[] = await Promise.all(
    lists.friends.map(async profile => {
      const at = located.get(profile.address);
      const place = at ? await placeName(at, here) : undefined;
      const status: Friend['status'] =
        at || session.isOnline(profile.address) ? 'online' : 'offline';
      return {
        ...toPerson(profile, place?.name),
        status,
        ...(place?.sameScene ? { samePlace: true } : {}),
      };
    }),
  );
  // Read last, so this never undoes a nearby-only refresh that landed while the friends loaded.
  const nearby = await nearbyPeople(session, { here, located }).catch(() => []);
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
