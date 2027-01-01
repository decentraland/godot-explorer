import { createSocialApi, isAddress, SocialApiError } from '../src/social/api';
import { timed } from '../src/social/http';
import { createLocations } from '../src/social/locations';
import { createProfileResolver } from '../src/social/profiles';
import { createSocialStream, type SocketLike } from '../src/social/stream';

const A = '0x00000000000000000000000000000000000000aa';
const B = '0x00000000000000000000000000000000000000bb';

type Call = { url: string; init?: RequestInit };

function fakeFetch(
  answer: (call: Call) => { status?: number; body?: unknown },
) {
  const calls: Call[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    const { status = 200, body } = answer(call);
    const text = body === undefined ? '' : JSON.stringify(body);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => text,
      json: async () => JSON.parse(text),
    } as Response;
  }) as typeof fetch;
  return { impl, calls };
}

const signer = () => {
  const signed: [string, string][] = [];
  const sign = async (method: string, url: string) => {
    signed.push([method, url]);
    return { 'x-identity-auth-chain-0': 'signed' };
  };
  return { sign, signed };
};

describe('social api', () => {
  it('signs each request and unwraps the data envelope', async () => {
    const { sign, signed } = signer();
    const { impl, calls } = fakeFetch(() => ({
      body: { data: { results: [{ address: A }], total: 1 } },
    }));
    const api = createSocialApi(() => 'https://social.test/', sign, impl);

    expect(await api.friends()).toEqual([{ address: A }]);
    expect(signed).toEqual([
      ['GET', 'https://social.test/v2/friends?limit=100&offset=0'],
    ]);
    expect(calls[0].init?.headers).toEqual({
      'x-identity-auth-chain-0': 'signed',
    });
  });

  it('uses signed profile actions, including a body on DELETE mutes', async () => {
    const { impl, calls } = fakeFetch(({ url, init }) =>
      init?.method !== 'GET'
        ? { status: 204 }
        : {
            body: {
              data: url.endsWith('friendship-status')
                ? { status: 1 }
                : { results: [{ address: A }], total: 1 },
            },
          },
    );
    const { sign, signed } = signer();
    const api = createSocialApi(() => 'https://social.test', sign, impl);
    expect(await api.relationship(A)).toBe('received');
    expect(await api.mutes()).toEqual([{ address: A }]);
    await api.setMuted(A, true);
    await api.setMuted(A, false);
    await api.block(A);
    await api.unfriend(A);
    expect(signed).toEqual([
      ['GET', `https://social.test/v1/users/${A}/friendship-status`],
      ['GET', 'https://social.test/v1/mutes?limit=100&offset=0'],
      ['POST', 'https://social.test/v1/mutes'],
      ['DELETE', 'https://social.test/v1/mutes'],
      ['POST', 'https://social.test/v1/blocks'],
      ['DELETE', `https://social.test/v1/friends/${A}`],
    ]);
    for (const i of [2, 3])
      expect(calls[i].init?.body).toBe(JSON.stringify({ muted_address: A }));
    expect(calls[4].init?.body).toBe(JSON.stringify({ address: A }));
    await expect(api.block('../bad')).rejects.toThrow('Invalid address');
    expect(signed).toHaveLength(6);
  });

  it('pages until a short page', async () => {
    const page = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `${i}`,
        address: A,
        createdAt: i,
      }));
    const { impl, calls } = fakeFetch(({ url }) => ({
      body: {
        data: { results: url.includes('offset=0') ? page(100) : page(3) },
      },
    }));
    const api = createSocialApi(
      () => 'https://social.test',
      signer().sign,
      impl,
    );

    expect(await api.requests('sent')).toHaveLength(103);
    expect(calls.map(c => c.url)).toEqual([
      'https://social.test/v2/friendship-requests?direction=sent&limit=100&offset=0',
      'https://social.test/v2/friendship-requests?direction=sent&limit=100&offset=100',
    ]);
  });

  it('sends writes as JSON and accepts an empty answer', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 204 }));
    const api = createSocialApi(
      () => 'https://social.test',
      signer().sign,
      impl,
    );

    await api.accept(A.toUpperCase().replace('0X', '0x'));
    await api.unblock(B);

    expect(calls[0].url).toBe(
      `https://social.test/v1/friendship-requests/${A}`,
    );
    expect(calls[0].init).toMatchObject({
      method: 'PATCH',
      body: JSON.stringify({ intention: 'accepted' }),
      headers: { 'Content-Type': 'application/json' },
    });
    expect(calls[1]).toMatchObject({
      url: `https://social.test/v1/blocks/${B}`,
      init: { method: 'DELETE', body: undefined },
    });
  });

  it('reports the status and the service message of a failure', async () => {
    const { impl } = fakeFetch(() => ({
      status: 409,
      body: { error: 'Conflict', message: 'request already exists' },
    }));
    const api = createSocialApi(
      () => 'https://social.test',
      signer().sign,
      impl,
    );

    const failure = api.sendRequest(A);
    await expect(failure).rejects.toBeInstanceOf(SocialApiError);
    await expect(failure).rejects.toThrow('409: request already exists');
  });

  it('never puts a non-address in a signed path', async () => {
    const { impl, calls } = fakeFetch(() => ({ status: 204 }));
    const api = createSocialApi(
      () => 'https://social.test',
      signer().sign,
      impl,
    );

    for (const bad of [
      '',
      '0x',
      `${A}0`,
      '0x/../../v1/blocks',
      `${A.slice(0, 41)}?`,
    ]) {
      expect(isAddress(bad)).toBe(false);
      await expect(api.cancel(bad)).rejects.toThrow('Invalid address');
    }
    expect(calls).toEqual([]);
  });
});

describe('timed fetch', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('gives up on a request that never answers after 15 s', async () => {
    const hung = ((_url: string, init?: RequestInit) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener('abort', () =>
          reject(new Error('aborted')),
        ),
      )) as typeof fetch;
    let outcome = 'pending';
    timed(hung)('https://social.test/v2/friends').then(
      () => (outcome = 'answered'),
      (error: Error) => (outcome = error.message),
    );

    await jest.advanceTimersByTimeAsync(14_999);
    expect(outcome).toBe('pending');
    await jest.advanceTimersByTimeAsync(1);
    expect(outcome).toBe('aborted');
  });

  it('passes the request and its answer through', async () => {
    const { impl, calls } = fakeFetch(() => ({ body: { ok: 1 } }));
    const response = await timed(impl)('https://social.test/v1/blocks', {
      method: 'POST',
      headers: { a: 'b' },
    });

    expect(await response.json()).toEqual({ ok: 1 });
    expect(calls[0].init).toMatchObject({
      method: 'POST',
      headers: { a: 'b' },
    });
    expect(calls[0].init?.signal).toBeDefined();
  });
});

describe('profile resolver', () => {
  const registry = (ids: string[]) =>
    ids.map(id => ({
      avatars: [
        {
          ethAddress: id.toUpperCase().replace('0X', '0x'),
          name: id === A ? 'Ana' : '',
          unclaimedName: 'Guest',
          hasClaimedName: id === A,
          avatar: { snapshots: { face256: `https://img.test/${id}` } },
        },
      ],
    }));

  it('resolves in order, falls back for misses and caches for five minutes', async () => {
    let clock = 0;
    const { impl, calls } = fakeFetch(({ init }) => {
      const { ids } = JSON.parse(String(init?.body)) as { ids: string[] };
      return { body: registry(ids.filter(id => id !== B)) };
    });
    const resolver = createProfileResolver(
      () => 'https://abr.test/profiles',
      impl,
      () => clock,
    );
    const C = A.replace('aa', 'cc');

    expect(await resolver.resolve([B, A, C])).toEqual([
      { address: B, name: B.slice(0, 6), claimed: false, picture: '' },
      {
        address: A,
        name: 'Ana',
        claimed: true,
        picture: `https://img.test/${A}`,
      },
      {
        address: C,
        name: 'Guest',
        claimed: false,
        picture: `https://img.test/${C}`,
      },
    ]);

    await resolver.resolve([A]);
    expect(calls).toHaveLength(1);
    await resolver.resolve([B]);
    expect(calls).toHaveLength(2);
    clock = 5 * 60 * 1000;
    await resolver.resolve([A]);
    expect(calls).toHaveLength(3);
  });

  it('asks at most a hundred addresses at a time', async () => {
    const { impl, calls } = fakeFetch(() => ({ body: [] }));
    const resolver = createProfileResolver(
      () => 'https://abr.test/profiles',
      impl,
    );
    const many = Array.from(
      { length: 150 },
      (_, i) => `0x${String(i).padStart(40, '0')}`,
    );

    await resolver.resolve(many);

    expect(
      calls.map(
        c => (JSON.parse(String(c.init?.body)) as { ids: string[] }).ids.length,
      ),
    ).toEqual([100, 50]);
  });

  it('degrades names, not friends, when the registry fails', async () => {
    const { impl } = fakeFetch(() => ({ status: 503 }));
    const resolver = createProfileResolver(
      () => 'https://abr.test/profiles',
      impl,
    );

    expect(await resolver.resolve([A])).toEqual([
      { address: A, name: A.slice(0, 6), claimed: false, picture: '' },
    ]);
  });
});

describe('locations', () => {
  const urls = () => ({
    archipelagoStats: 'https://stats.test',
    worldsContentServer: 'https://worlds.test/world/',
  });

  it('finds Genesis City in one request and worlds only for the ones asked', async () => {
    const { impl, calls } = fakeFetch(({ url }) => {
      if (url.endsWith('/comms/peers')) {
        return {
          body: {
            peers: [
              {
                address: A.toUpperCase().replace('0X', '0x'),
                parcel: [-3, '7'],
              },
              { address: '0xdd', parcel: [null, 1] },
            ],
          },
        };
      }
      return { body: url.includes(B) ? { world: 'party.dcl.eth' } : {} };
    });
    const located = await createLocations(urls, impl).locate([A, B], [A, B]);

    expect([...located]).toEqual([
      [A, { kind: 'genesis', x: -3, y: 7 }],
      [B, { kind: 'world', name: 'party.dcl.eth' }],
    ]);
    expect(calls.map(c => c.url)).toEqual([
      'https://stats.test/comms/peers',
      `https://worlds.test/wallet/${B}/connected-world`,
    ]);
  });
});

describe('stream', () => {
  class FakeSocket implements SocketLike {
    onmessage: SocketLike['onmessage'] = null;
    onclose: SocketLike['onclose'] = null;
    onerror: SocketLike['onerror'] = null;
    sent: unknown[] = [];
    closed = false;
    constructor(
      readonly url: string,
      readonly headers: Record<string, string>,
    ) {}
    send(data: string) {
      this.sent.push(JSON.parse(data));
    }
    close() {
      this.closed = true;
    }
    receive(message: object) {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
  }

  function setup() {
    const sockets: FakeSocket[] = [];
    const events: [string, unknown][] = [];
    let lives = 0;
    const { sign, signed } = signer();
    const stream = createSocialStream({
      url: () => 'wss://social.test/v1/stream',
      sign,
      onEvent: (name, data) => events.push([name, data]),
      onLive: () => {
        lives += 1;
      },
      socket: (url, headers) => {
        const socket = new FakeSocket(url, headers);
        sockets.push(socket);
        return socket;
      },
    });
    return { stream, sockets, events, signed, lives: () => lives };
  }

  const settle = () => jest.advanceTimersByTimeAsync(0);

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('signs the upgrade and subscribes to every stream once the server is ready', async () => {
    const { stream, sockets, events, signed, lives } = setup();
    stream.start();
    await settle();

    expect(signed).toEqual([['get', 'wss://social.test/v1/stream']]);
    expect(sockets[0].headers).toEqual({ 'x-identity-auth-chain-0': 'signed' });
    sockets[0].receive({ type: 'ready' });
    expect(sockets[0].sent).toEqual([
      {
        type: 'subscribe',
        id: 'friendship_updates-1',
        stream: 'friendship_updates',
      },
      {
        type: 'subscribe',
        id: 'friend_connectivity_updates-2',
        stream: 'friend_connectivity_updates',
      },
      { type: 'subscribe', id: 'block_updates-3', stream: 'block_updates' },
    ]);
    expect(lives()).toBe(1);
    sockets[0].receive({ type: 'ready' });
    expect(sockets[0].sent).toHaveLength(3);
    expect(lives()).toBe(1);

    sockets[0].receive({
      type: 'event',
      id: 'block_updates-3',
      stream: 'block_updates',
      data: { address: A, isBlocked: true },
    });
    sockets[0].receive({
      type: 'event',
      id: 'stale-9',
      stream: 'block_updates',
      data: {},
    });
    expect(events).toEqual([
      ['block_updates', { address: A, isBlocked: true }],
    ]);
    stream.stop();
  });

  it('reconnects with a growing delay and resubscribes', async () => {
    const { stream, sockets, lives } = setup();
    stream.start();
    await settle();
    sockets[0].onclose?.();
    await jest.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(2);

    sockets[1].onerror?.();
    await jest.advanceTimersByTimeAsync(1999);
    expect(sockets).toHaveLength(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(sockets).toHaveLength(3);

    sockets[2].receive({ type: 'ready' });
    sockets[2].receive({ type: 'end', id: 'block_updates-3' });
    expect(sockets[2].closed).toBe(true);
    expect(lives()).toBe(1);
    stream.stop();
  });

  it('drops the connection on an error that names no subscription', async () => {
    const { stream, sockets } = setup();
    stream.start();
    await settle();
    sockets[0].receive({ type: 'ready' });

    sockets[0].receive({ type: 'error', id: 'stale-9' });
    expect(sockets[0].closed).toBe(false);
    sockets[0].receive({ type: 'error', message: 'internal' });
    expect(sockets[0].closed).toBe(true);
    stream.stop();
  });

  it('closes a socket that went silent and pings a live one', async () => {
    const { stream, sockets } = setup();
    stream.start();
    await settle();
    sockets[0].receive({ type: 'ready' });

    await jest.advanceTimersByTimeAsync(30_000);
    expect(sockets[0].sent).toContainEqual({ type: 'ping' });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(sockets[0].closed).toBe(true);
    stream.stop();
  });

  it('stays down once stopped, even mid-connect', async () => {
    const { stream, sockets } = setup();
    stream.start();
    stream.stop();
    stream.start();
    stream.stop();
    await jest.advanceTimersByTimeAsync(120_000);
    expect(sockets).toHaveLength(0);
  });
});
