/**
 * One signed-in account's friends: the lists from the HTTP API, kept current by the stream, and
 * the blocked addresses handed to the core so the world hides them.
 */
import { createSocialApi, type Signer } from './api';
import { createLocations, type FriendLocation } from './locations';
import {
  createProfileResolver,
  unresolved,
  type SocialProfile,
} from './profiles';
import {
  createSocialStream,
  type SocketFactory,
  type StreamName,
} from './stream';

export type FriendRequest = {
  id: string;
  profile: SocialProfile;
  createdAt: number;
};

export type SocialLists = {
  friends: SocialProfile[];
  received: FriendRequest[];
  sent: FriendRequest[];
  blocked: SocialProfile[];
};

export type NearbyPlayer = {
  address: string;
  name: string;
  hasClaimedName: boolean;
  profilePictureUrl: string;
};

/** What a change touched: the nearby players alone need no other list fetched again. */
export type SocialChange = 'friends' | 'nearby';

export type SocialUrls = {
  socialApi: string;
  socialStream: string;
  assetBundleRegistryProfiles: string;
  archipelagoStats: string;
  worldsContentServer: string;
};

export type SocialDeps = {
  urls: () => SocialUrls;
  sign: Signer;
  setBlocked: (addresses: string[]) => void;
  setChatMutes: (addresses: string[]) => void;
  nearby: () => NearbyPlayer[];
  onNearby: (listener: () => void) => () => void;
  fetch?: typeof fetch;
  socket?: SocketFactory;
};

const lower = (address: string) => address.toLowerCase();

export function createSocialSession(deps: SocialDeps) {
  const playerListeners = new Set<(address?: string) => void>();
  const api = createSocialApi(
    () => deps.urls().socialApi,
    deps.sign,
    deps.fetch,
  );
  const profiles = createProfileResolver(
    () => deps.urls().assetBundleRegistryProfiles,
    deps.fetch,
  );
  const locations = createLocations(deps.urls, deps.fetch);
  const listeners = new Set<(change: SocialChange) => void>();
  const online = new Set<string>();
  /** Who blocked the user: hidden in the world like the ones the user blocked. */
  let blockedBy = new Set<string>();
  const pendingBlocks = new Set<string>();
  let hidden = new Set<string>();
  let mutes: Set<string> | undefined;
  let muteLoad: Promise<void> | undefined;
  let muteLoadFailed = false;
  let lists: SocialLists | null = null;
  let firstLoad: Promise<SocialLists> | null = null;
  let generation = 0;
  let wasLive = false;
  let stopped = false;
  let stopNearby = () => {};

  const notify = (change: SocialChange) =>
    listeners.forEach(listener => listener(change));

  function pushBlocked() {
    if (!stopped) {
      hidden = new Set([
        ...(lists?.blocked.map(p => p.address) ?? []),
        ...pendingBlocks,
        ...blockedBy,
      ]);
      deps.setBlocked([...hidden]);
    }
  }

  // Text mutes must never reach setBlocked: that also hides avatars and voice.
  function loadMutes(retry = false) {
    // Share failures too: only a reconnect or an explicit retry starts another request.
    if (muteLoad && !(retry && muteLoadFailed)) return muteLoad;
    muteLoadFailed = false;
    muteLoad = api
      .mutes()
      .then(rows => {
        if (stopped) return;
        mutes = new Set(rows.map(row => lower(row.address)));
        deps.setChatMutes([...mutes]);
        if (mutes.size) notify('friends');
      })
      .catch(error => {
        muteLoadFailed = true;
        throw error;
      });
    return muteLoad;
  }

  async function fetchLists(mine: number): Promise<SocialLists> {
    const [friends, received, sent, blocks, status] = await Promise.all([
      api.friends(),
      api.requests('received'),
      api.requests('sent'),
      api.blocks(),
      api.blockingStatus().catch(() => null),
    ]);
    if (status && mine === generation && !stopped) {
      blockedBy = new Set(status.blockedByUsers.map(lower));
    }
    const excluded = new Set([
      ...blocks.map(b => lower(b.address)),
      ...pendingBlocks,
      ...blockedBy,
    ]);
    const visibleFriends = friends.filter(f => !excluded.has(lower(f.address)));
    const resolved = await profiles.resolve([
      ...visibleFriends.map(f => f.address),
      ...received.map(r => r.address),
      ...sent.map(r => r.address),
      ...blocks.map(b => b.address),
    ]);
    const take = (count: number) => resolved.splice(0, count);
    const asRequests = (entries: typeof received) =>
      take(entries.length).map((profile, i) => ({
        id: entries[i].id,
        createdAt: entries[i].createdAt,
        profile,
      }));
    return {
      friends: take(visibleFriends.length),
      received: asRequests(received),
      sent: asRequests(sent),
      blocked: take(blocks.length),
    };
  }

  /** Fetches every list again; an older fetch that ends later never overwrites a newer one. */
  function reload(): Promise<SocialLists> {
    const mine = ++generation;
    return fetchLists(mine).then(next => {
      if (mine === generation && !stopped) {
        for (const p of next.blocked) pendingBlocks.delete(p.address);
        for (const address of pendingBlocks)
          next.blocked.push(unresolved(address));
        lists = next;
        pushBlocked();
        notify('friends');
      }
      return lists ?? next;
    });
  }

  const refresh = () => {
    if (!stopped) reload().catch(() => undefined);
  };

  function onEvent(stream: StreamName, data: unknown) {
    const event = (data ?? {}) as {
      address?: unknown;
      status?: unknown;
      isBlocked?: unknown;
    };
    if (typeof event.address !== 'string') {
      return;
    }
    const address = lower(event.address);
    if (stream === 'friend_connectivity_updates') {
      // As in 1.x, only `online` counts: `away` friends sit with the offline ones.
      const was = online.has(address);
      if (event.status === 'online') {
        online.add(address);
      } else {
        online.delete(address);
      }
      if (was !== online.has(address)) {
        notify('friends');
      }
      return;
    }
    if (stream === 'block_updates') {
      if (event.isBlocked === true) {
        blockedBy.add(address);
      } else {
        blockedBy.delete(address);
      }
      pushBlocked();
    }
    playerListeners.forEach(listener => listener(address));
    refresh();
  }

  const stream = createSocialStream({
    url: () => deps.urls().socialStream,
    sign: deps.sign,
    onEvent,
    onLive: () => {
      // A reconnect may have missed events: the server sends the current statuses again.
      if (wasLive) {
        online.clear();
        loadMutes(true).catch(() => undefined);
        playerListeners.forEach(listener => listener());
        refresh();
      }
      wasLive = true;
    },
    socket: deps.socket,
  });

  /** The lists, fetched the first time; a failed first fetch is tried again on the next call. */
  function current(): Promise<SocialLists> {
    if (lists) {
      return Promise.resolve(lists);
    }
    firstLoad ??= reload().finally(() => {
      firstLoad = null;
    });
    return firstLoad;
  }

  const write =
    (run: (address: string) => Promise<unknown>) => async (address: string) => {
      if (stopped) return;
      address = lower(address);
      await run(address);
      if (stopped) return;
      if (run === api.block || run === api.unblock) {
        ++generation;
        if (run === api.block) pendingBlocks.add(address);
        else pendingBlocks.delete(address);
        if (lists) {
          const blocked = lists.blocked.filter(p => p.address !== address);
          if (run === api.block) blocked.push(unresolved(address));
          lists = {
            ...lists,
            blocked,
            friends: lists.friends.filter(p => p.address !== address),
            sent: lists.sent.filter(r => r.profile.address !== address),
            received: lists.received.filter(r => r.profile.address !== address),
          };
        }
        pushBlocked();
        notify('friends');
      }
      playerListeners.forEach(listener => listener(address));
      refresh();
    };

  return {
    start() {
      stream.start();
      stopNearby = deps.onNearby(() => notify('nearby'));
      current().catch(() => undefined);
      loadMutes().catch(() => undefined);
    },
    stop() {
      stopped = true;
      stream.stop();
      stopNearby();
      listeners.clear();
      playerListeners.clear();
    },
    current,
    /** Whether the stream last said `address` is online. */
    isOnline: (address: string) => online.has(lower(address)),
    /** Where the friends are: every friend is looked for in Genesis City, the online ones in worlds. */
    locate: async (): Promise<Map<string, FriendLocation>> => {
      const everyone = (await current()).friends.map(f => f.address);
      return locations.locate(
        everyone,
        everyone.filter(a => online.has(a)),
      );
    },
    /** The players in the world the user has no tie with yet, with a face where one is known. */
    nearby: async (): Promise<SocialProfile[]> => {
      const known = await current();
      const tied = new Set(
        [
          ...known.friends,
          ...known.blocked,
          ...known.received.map(r => r.profile),
          ...known.sent.map(r => r.profile),
        ].map(p => p.address),
      );
      const players = deps
        .nearby()
        .map(p => ({ ...p, address: lower(p.address) }))
        .filter(p => !tied.has(p.address) && !blockedBy.has(p.address));
      const faceless = players
        .filter(p => !p.profilePictureUrl)
        .map(p => p.address);
      const faces = new Map(
        (await profiles.resolve(faceless)).map(p => [p.address, p.picture]),
      );
      return players.map(p => ({
        address: p.address,
        name: p.name || unresolved(p.address).name,
        claimed: p.hasClaimedName,
        picture: p.profilePictureUrl || faces.get(p.address) || '',
      }));
    },
    subscribe(listener: (change: SocialChange) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribePlayer(address: string, listener: () => void) {
      const handle = (changed?: string) => {
        if (!changed || changed === lower(address)) listener();
      };
      playerListeners.add(handle);
      return () => {
        playerListeners.delete(handle);
      };
    },
    async relationship(address: string) {
      // A block without a previous friendship has no friendship action.
      const [status, blocks] = await Promise.all([
        api.relationship(address),
        api.blockingStatus().catch(() => null),
      ]);
      const key = lower(address);
      const matches = (value: string) => lower(value) === key;
      if (
        pendingBlocks.has(key) ||
        (blocks
          ? blocks.blockedUsers.some(matches)
          : lists?.blocked.some(p => matches(p.address)))
      )
        return 'blocked' as const;
      if (blocks ? blocks.blockedByUsers.some(matches) : blockedBy.has(key))
        return 'blockedBy' as const;
      return status;
    },
    async mutual(address: string) {
      const page = await api.mutual(address);
      if (!page?.total) return null;
      const faces = await profiles.resolve(page.results.map(p => p.address));
      return { count: page.total, faces };
    },
    loadMutes,
    isMuted: (address: string) => mutes?.has(lower(address)) ?? false,
    hidesChat(address: string) {
      const key = lower(address);
      return hidden.has(key) || !!mutes?.has(key);
    },
    async setMuted(address: string, muted: boolean) {
      await loadMutes();
      if (stopped || !mutes) throw new Error('Social session closed');
      await api.setMuted(address, muted);
      if (stopped) return;
      if (muted) mutes.add(lower(address));
      else mutes.delete(lower(address));
      deps.setChatMutes([...mutes]);
      notify('friends');
      playerListeners.forEach(listener => listener(lower(address)));
    },
    block: write(api.block),
    unfriend: write(api.unfriend),
    accept: write(api.accept),
    reject: write(api.reject),
    cancel: write(api.cancel),
    sendRequest: write(api.sendRequest),
    unblock: write(api.unblock),
  };
}

export type SocialSession = ReturnType<typeof createSocialSession>;
