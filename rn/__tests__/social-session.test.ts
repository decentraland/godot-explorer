import { createSocialSession, type NearbyPlayer } from '../src/social/session';
import type { SocketLike } from '../src/social/stream';

const addr = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const [ANA, BEN, CAT, DAN, EVE, FOX, GUS, HAL] = [1, 2, 3, 4, 5, 6, 7, 8].map(
  addr,
);

const URLS = {
  socialApi: 'https://social.test',
  socialStream: 'wss://social.test/v1/stream',
  assetBundleRegistryProfiles: 'https://abr.test/profiles',
  archipelagoStats: 'https://stats.test',
  worldsContentServer: 'https://worlds.test/world/',
};

function service() {
  const state = {
    friends: [ANA, BEN, FOX],
    received: [CAT],
    sent: [DAN],
    blocks: [EVE],
    blockedBy: [FOX],
    mutes: [GUS],
    peers: [] as { address: string; parcel: [number, number] }[],
  };
  const writes: string[] = [];
  const failures = new Set<string>();
  const requests: string[] = [];
  let reads = 0;
  const page = (results: unknown[]) => ({
    data: { results, total: results.length },
  });
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const path = url.replace(/^https:\/\/[^/]+/, '').split('?')[0];
    requests.push(path);
    if (failures.has(path)) throw new Error('offline');
    let body: unknown = {};
    if (url.startsWith(URLS.assetBundleRegistryProfiles)) {
      const { ids } = JSON.parse(String(init?.body)) as { ids: string[] };
      body = ids.map(id => ({
        avatars: [
          {
            ethAddress: id,
            name: `name-${id.slice(-1)}`,
            hasClaimedName: true,
          },
        ],
      }));
    } else if (path === '/comms/peers') {
      body = { peers: state.peers };
    } else if (method !== 'GET') {
      writes.push(`${method} ${path}`);
      return { ok: true, status: 204, text: async () => '' } as Response;
    } else {
      reads += path === '/v2/friends' ? 1 : 0;
      const entries = (list: string[]) =>
        list.map((address, i) => ({ id: `r${i}`, address, createdAt: i }));
      body =
        path === '/v2/friends'
          ? page(state.friends.map(address => ({ address })))
          : path === '/v2/blocks'
          ? page(state.blocks.map(address => ({ address })))
          : path.endsWith('/friendship-status')
          ? { data: { status: 7 } }
          : path === '/v1/mutes'
          ? page(entries(state.mutes))
          : path === '/v1/blocking-status'
          ? {
              data: {
                blockedUsers: state.blocks,
                blockedByUsers: state.blockedBy,
              },
            }
          : url.includes('direction=received')
          ? page(entries(state.received))
          : page(entries(state.sent));
    }
    const text = JSON.stringify(body);
    return {
      ok: true,
      status: 200,
      text: async () => text,
      json: async () => body,
    } as Response;
  }) as typeof fetch;
  return { state, writes, failures, requests, fetchImpl, reads: () => reads };
}

function setup(nearby: NearbyPlayer[] = []) {
  const server = service();
  const sockets: SocketLike[] = [];
  const blocked: string[][] = [];
  const textMutes: string[][] = [];
  let nearbyListener = () => {};
  const session = createSocialSession({
    urls: () => URLS,
    sign: async () => ({}),
    setBlocked: list => blocked.push(list),
    setChatMutes: list => textMutes.push(list),
    nearby: () => nearby,
    onNearby: listener => {
      nearbyListener = listener;
      return () => {
        nearbyListener = () => {};
      };
    },
    fetch: server.fetchImpl,
    socket: () => {
      const socket: SocketLike = {
        onmessage: null,
        onclose: null,
        onerror: null,
        send: () => {},
        close: () => {},
      };
      sockets.push(socket);
      return socket;
    },
  });
  const changes = { count: 0, last: '' };
  session.subscribe(change => {
    changes.count += 1;
    changes.last = change;
  });
  const receive = (message: object) =>
    sockets[sockets.length - 1].onmessage?.({ data: JSON.stringify(message) });
  const event = (stream: string, data: object) => {
    const ids: Record<string, number> = {
      friendship_updates: 1,
      friend_connectivity_updates: 2,
      block_updates: 3,
    };
    const offset = (sockets.length - 1) * 3;
    receive({
      type: 'event',
      id: `${stream}-${ids[stream] + offset}`,
      stream,
      data,
    });
  };
  return {
    server,
    session,
    blocked,
    textMutes,
    changes,
    receive,
    event,
    sockets,
    emitNearby: () => nearbyListener(),
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
};

describe('social session', () => {
  it('keeps text mutes out of engine blocks and rejects writes after sign-out', async () => {
    const { session, blocked, server, textMutes } = setup();
    session.start();
    await session.current();
    await session.loadMutes();
    expect(session.hidesChat(GUS)).toBe(true);
    expect(session.hidesChat(FOX)).toBe(true);
    await session.setMuted(GUS, false);
    expect(session.hidesChat(GUS)).toBe(false);
    await session.setMuted(ANA, true);
    expect(session.hidesChat(ANA)).toBe(true);
    expect(blocked.flat()).not.toContain(ANA);
    expect(textMutes).toEqual([[GUS], [], [ANA]]);
    session.stop();
    await session.block(BEN);
    expect(server.writes).toEqual(['DELETE /v1/mutes', 'POST /v1/mutes']);
  });

  it('remembers a mute failure until a reconnect, then updates the engine', async () => {
    jest.useFakeTimers();
    const { session, server, receive, sockets, textMutes } = setup();
    try {
      server.failures.add('/v1/mutes');
      session.start();
      await jest.advanceTimersByTimeAsync(0);
      receive({ type: 'ready' });
      await expect(session.loadMutes()).rejects.toThrow();
      expect(server.requests.filter(p => p === '/v1/mutes')).toHaveLength(1);
      server.failures.clear();
      sockets[0].onclose?.();
      await jest.advanceTimersByTimeAsync(1000);
      receive({ type: 'ready' });
      await jest.advanceTimersByTimeAsync(0);
      expect(textMutes).toEqual([[GUS]]);
      expect(session.hidesChat(GUS)).toBe(true);
    } finally {
      session.stop();
      jest.useRealTimers();
    }
  });

  it('uses cached blocks in both directions when the status endpoint fails', async () => {
    const { session, server } = setup();
    await session.current();
    server.failures.add('/v1/blocking-status');
    expect(await session.relationship(EVE)).toBe('blocked');
    expect(await session.relationship(FOX)).toBe('blockedBy');
    expect(await session.relationship(HAL)).toBe('none');
  });

  it('keeps a local block through a stream update and a stale list until unblocked', async () => {
    const { session, server, blocked, event, receive } = setup();
    server.failures.add('/v2/blocks');
    session.start();
    await expect(session.current()).rejects.toThrow();
    receive({ type: 'ready' });
    await session.block(HAL);
    event('block_updates', { address: GUS, isBlocked: true });
    expect(blocked[blocked.length - 1]).toContain(HAL);
    server.failures.clear();
    await flush();
    await session.current();
    expect(session.hidesChat(HAL)).toBe(true);
    await session.unblock(HAL);
    expect(session.hidesChat(HAL)).toBe(false);
    session.stop();
  });

  it('checks blocks even for someone with no friendship history', async () => {
    const { session } = setup();
    expect(await session.relationship(EVE)).toBe('blocked');
    expect(await session.relationship(FOX)).toBe('blockedBy');
    expect(await session.relationship(HAL)).toBe('none');
  });

  it('loads the lists with profiles and hides both directions of a block', async () => {
    const { session, blocked } = setup();
    session.start();
    const lists = await session.current();

    expect(lists.friends.map(f => f.address)).toEqual([ANA, BEN]);
    expect(lists.friends[0]).toEqual({
      address: ANA,
      name: 'name-1',
      claimed: true,
      picture: '',
    });
    expect(lists.received.map(r => [r.id, r.profile.address])).toEqual([
      ['r0', CAT],
    ]);
    expect(lists.sent.map(r => r.profile.address)).toEqual([DAN]);
    expect(lists.blocked.map(p => p.address)).toEqual([EVE]);
    expect(blocked).toEqual([[EVE, FOX]]);
    session.stop();
  });

  it('follows connectivity without refetching, and refetches on friendship and block events', async () => {
    const { session, server, blocked, changes, receive, event } = setup();
    session.start();
    await session.current();
    await flush();
    receive({ type: 'ready' });
    const before = changes.count;

    event('friend_connectivity_updates', {
      address: ANA.toUpperCase().replace('0X', '0x'),
      status: 'online',
    });
    expect(session.isOnline(ANA)).toBe(true);
    event('friend_connectivity_updates', { address: ANA, status: 'away' });
    expect(session.isOnline(ANA)).toBe(false);
    expect([changes.count, changes.last]).toEqual([before + 2, 'friends']);
    expect(server.reads()).toBe(1);

    server.state.received = [];
    event('friendship_updates', { action: 'cancel', address: CAT });
    await flush();
    expect(server.reads()).toBe(2);
    expect((await session.current()).received).toEqual([]);

    event('block_updates', { address: GUS, isBlocked: true });
    expect(blocked[blocked.length - 1]).toEqual([EVE, FOX, GUS]);
    event('block_updates', { address: GUS, isBlocked: false });
    expect(blocked[blocked.length - 1]).toEqual([EVE, FOX]);
    session.stop();
  });

  it('starts over the online set and refetches after a reconnect', async () => {
    jest.useFakeTimers();
    const { session, server, receive, event, sockets } = setup();
    session.start();
    await jest.advanceTimersByTimeAsync(0);
    receive({ type: 'ready' });
    event('friend_connectivity_updates', { address: ANA, status: 'online' });
    const reads = server.reads();

    sockets[0].onclose?.();
    await jest.advanceTimersByTimeAsync(1_000);
    receive({ type: 'ready' });
    await jest.advanceTimersByTimeAsync(0);

    expect(session.isOnline(ANA)).toBe(false);
    expect(server.reads()).toBe(reads + 1);
    session.stop();
    jest.useRealTimers();
  });

  it('lists the nearby players but the blocked, and tells listeners when they change', async () => {
    const player = (address: string, picture = ''): NearbyPlayer => ({
      address,
      name: `p-${address.slice(-1)}`,
      hasClaimedName: false,
      profilePictureUrl: picture,
    });
    const { session, changes, emitNearby } = setup([
      player(ANA),
      player(CAT),
      player(EVE),
      player(FOX),
      player(GUS, 'https://img.test/gus'),
      player(HAL),
    ]);
    session.start();

    expect(await session.nearby()).toEqual([
      { address: ANA, name: 'p-1', claimed: false, picture: '' },
      { address: CAT, name: 'p-3', claimed: false, picture: '' },
      {
        address: GUS,
        name: 'p-7',
        claimed: false,
        picture: 'https://img.test/gus',
      },
      { address: HAL, name: 'p-8', claimed: false, picture: '' },
    ]);
    const before = changes.count;
    emitNearby();
    expect([changes.count, changes.last]).toEqual([before + 1, 'nearby']);
    session.stop();
  });

  it('locates the friends and anyone else asked for in Genesis City', async () => {
    const { session, server } = setup();
    server.state.peers = [
      { address: ANA, parcel: [1, 2] },
      { address: GUS, parcel: [3, 4] },
      { address: HAL, parcel: [5, 6] },
    ];
    session.start();

    const located = await session.locate([GUS, ANA.toUpperCase()]);

    expect([...located.keys()].sort()).toEqual([ANA, GUS]);
    session.stop();
  });

  it('writes, then refetches; a stopped session tells nobody', async () => {
    const { session, server, blocked, changes } = setup();
    session.start();
    await session.current();

    await session.accept(CAT);
    await session.sendRequest(GUS);
    await session.unblock(EVE);
    expect(server.writes).toEqual([
      `PATCH /v1/friendship-requests/${CAT}`,
      'POST /v1/friendship-requests',
      `DELETE /v1/blocks/${EVE}`,
    ]);
    await flush();

    session.stop();
    const [seen, pushed] = [changes.count, blocked.length];
    server.state.blocks = [];
    await session.accept(CAT);
    await flush();
    expect([changes.count, blocked.length]).toEqual([seen, pushed]);
  });
});
