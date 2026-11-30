import { core } from '../core';
import { onCoreEvents } from '../core/events';
import { State_Tags, type State } from '../core/native';
import { createFriendPlaces } from './places';
import { createSocialSession, type SocialSession } from './session';

export type { SocialSession } from './session';

/** The place at a friend's location; shared by the menu and Discover. */
export const friendPlace = createFriendPlaces();

let session: SocialSession | null = null;
let owner = '';

/** The signed-in account's friends; `null` for guests and while signed out. */
export function socialSession(): SocialSession | null {
  return session;
}

const SIGNED_OUT = [
  State_Tags.Booting,
  State_Tags.SignedOut,
  State_Tags.SigningIn,
];

function accountOf(state: State): string {
  if (SIGNED_OUT.includes(state.tag)) {
    return '';
  }
  try {
    return core().isGuest() ? '' : (core().address() ?? '').toLowerCase();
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
    return;
  }
  session = createSocialSession({
    urls: () => core().urls(),
    sign: async (method, url) =>
      Object.fromEntries(
        (await core().socialSignedHeaders(method, url)).map(h => [
          h.name,
          h.value,
        ]),
      ),
    setBlocked: addresses => core().setBlockedUsers(addresses),
    nearby: () => core().nearbyPlayers(),
    onNearby: listener => onCoreEvents({ nearby: listener }),
  });
  session.start();
}

/** Keeps one session per signed-in, non-guest account, from sign-in to sign-out. */
export function startSocial(): () => void {
  sync(core().state());
  return onCoreEvents({ stateChanged: sync });
}
