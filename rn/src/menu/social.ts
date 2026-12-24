import type { Friend, FriendRequest, Person, SocialData } from './types';

export type SocialTab = 'friends' | 'requests' | 'nearby';

export type SocialState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'guest' }
  | ({ status: 'ready' } & SocialData);

/** A change shown before the service confirms it. */
export type SocialEdit =
  | { type: 'accepted'; address: string }
  | { type: 'removed'; address: string }
  | { type: 'requested'; address: string }
  | { type: 'unblocked'; address: string };

/** `pending` edits are applied again over lists read before the service had them. */
export type SocialAction =
  | { type: 'loaded'; data: SocialData; pending?: SocialEdit[] }
  | { type: 'failed' }
  | { type: 'loading' }
  | { type: 'guest' }
  | { type: 'nearby'; nearby: Person[]; pending?: SocialEdit[] }
  | SocialEdit;

export function socialReducer(
  state: SocialState,
  action: SocialAction,
): SocialState {
  if (action.type === 'loaded') {
    return replay({ status: 'ready', ...action.data }, action.pending);
  }
  if (action.type === 'failed') {
    return { status: 'error' };
  }
  if (action.type === 'loading') {
    return { status: 'loading' };
  }
  if (action.type === 'guest') {
    return { status: 'guest' };
  }
  if (state.status !== 'ready') {
    return state;
  }
  if (action.type === 'nearby') {
    return replay({ ...state, nearby: action.nearby }, action.pending);
  }
  const { address } = action;
  switch (action.type) {
    case 'accepted': {
      const accepted = state.requests.find(
        r => r.address === address && r.direction === 'received',
      );
      const friend: Friend[] = accepted
        ? [{ ...stripDirection(accepted), status: 'offline' }]
        : [];
      return {
        ...state,
        friends: [...state.friends, ...friend],
        requests: state.requests.filter(r => r.address !== address),
      };
    }
    case 'removed':
      return {
        ...state,
        requests: state.requests.filter(r => r.address !== address),
      };
    case 'requested': {
      const person = state.nearby.find(p => p.address === address);
      return person && !state.requests.some(r => r.address === address)
        ? {
            ...state,
            requests: [...state.requests, { ...person, direction: 'sent' }],
          }
        : state;
    }
    case 'unblocked':
      return {
        ...state,
        friends: state.friends.map(f =>
          f.address === address && f.status === 'blocked'
            ? { ...f, status: 'offline' }
            : f,
        ),
      };
  }
}

const replay = (state: SocialState, pending: SocialEdit[] = []) =>
  pending.reduce(socialReducer, state);

/** Whether lists from the service already show `edit`, so it need not be applied again. */
export function showsEdit(data: SocialData, edit: SocialEdit): boolean {
  const { address } = edit;
  switch (edit.type) {
    case 'accepted':
    case 'removed':
      return !data.requests.some(r => r.address === address);
    case 'requested':
      return data.requests.some(
        r => r.address === address && r.direction === 'sent',
      );
    case 'unblocked':
      return !data.friends.some(
        f => f.address === address && f.status === 'blocked',
      );
  }
}

function stripDirection(r: FriendRequest): Person {
  return {
    address: r.address,
    name: r.name,
    claimed: r.claimed,
    avatar: r.avatar,
    color: r.color,
    place: r.place,
  };
}

export function groupFriends(friends: Friend[]) {
  return {
    online: friends.filter(f => f.status === 'online'),
    offline: friends.filter(f => f.status === 'offline'),
    blocked: friends.filter(f => f.status === 'blocked'),
  };
}

export function groupRequests(requests: FriendRequest[]) {
  return {
    received: requests.filter(r => r.direction === 'received'),
    sent: requests.filter(r => r.direction === 'sent'),
  };
}

/** FRIENDS, or NEARBY while the player has no friends yet, so they can add some. */
export function defaultTab(state: SocialState): SocialTab {
  return state.status === 'ready' &&
    !state.friends.some(f => f.status !== 'blocked')
    ? 'nearby'
    : 'friends';
}

/** Counts shown next to the tabs and used for the REQUESTS dot. */
export function tabBadges(state: SocialState) {
  if (state.status !== 'ready') {
    return { requests: 0, nearby: 0 };
  }
  return {
    requests: groupRequests(state.requests).received.length,
    nearby: state.nearby.length,
  };
}
