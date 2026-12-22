import { core } from '../core';
import { onCoreEvents } from '../core/events';
import { State_Tags, type State } from '../core/native';
import { createFriendPlaces } from './places';
import {
  createSocialSession,
  type SocialChange,
  type SocialSession,
} from './session';

export type { SocialSession } from './session';

/** The place at a friend's location; shared by the menu and Discover. */
export const friendPlace = createFriendPlaces();

let session: SocialSession | null = null;
let owner = '';
const listeners = new Set<(change: SocialChange) => void>();

/** The signed-in account's friends; `null` while signed out. */
export function socialSession(): SocialSession | null {
  return session;
}

/** Hears every change of whichever session is current, and a `friends` change when it is replaced. */
export function subscribeSocial(
  listener: (change: SocialChange) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const notify = (change: SocialChange) =>
  listeners.forEach(listener => listener(change));

const SIGNED_OUT = [
  State_Tags.Booting,
  State_Tags.SignedOut,
  State_Tags.SigningIn,
];

function accountOf(state: State): string {
  if (SIGNED_OUT.includes(state.tag)) {
    return '';
  }
  // No `isGuest()` check: the guest login is a real, server-managed wallet that keeps its friends.
  try {
    return (core().address() ?? '').toLowerCase();
  } catch {
    return '';
  }
}

function sync(state: State) {
  const account = accountOf(state);
  if (account === owner) {
    return;
  }
  session?.stop();
  session = null;
  owner = account;
  if (!account) {
    notify('friends');
    return;
  }
  session = createSocialSession({
    urls: () => core().urls(),
    sign: async (method, url) => {
      const headers = await core().socialSignedHeaders(method, url);
      if (owner !== account || core().address()?.toLowerCase() !== account) {
        throw new Error('Social account changed');
      }
      return Object.fromEntries(headers.map(h => [h.name, h.value]));
    },
    setBlocked: addresses => core().setBlockedUsers(addresses),
    setChatMutes: addresses => {
      if (core().address()?.toLowerCase() === account)
        core().setChatMutes(addresses);
    },
    nearby: () => core().nearbyPlayers(),
    onNearby: listener => onCoreEvents({ nearby: listener }),
  });
  session.subscribe(notify);
  session.start();
  notify('friends');
}

/** Keeps one session per signed-in account, from sign-in to sign-out. */
export function startSocial(): () => void {
  sync(core().state());
  return onCoreEvents({ stateChanged: sync });
}
