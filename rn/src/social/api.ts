/**
 * The social service's HTTP API (social-service-ea `docs/openapi.yaml`): `/v2` reads that answer
 * addresses only, `/v1` writes. Every request carries the core's signed-fetch headers.
 */
import { timed } from './http';

export type Signer = (
  method: string,
  url: string,
) => Promise<Record<string, string>>;

export type AddressEntry = { address: string };
export type RequestEntry = {
  id: string;
  address: string;
  createdAt: number;
  message?: string;
};
export type BlockingStatus = {
  blockedUsers: string[];
  blockedByUsers: string[];
};

// social-service-ea GetFriendshipStatus200OkResponse, indexed by the wire code.
const relationships = [
  'sent',
  'received',
  'none',
  'friends',
  'none',
  'none',
  'blocked',
  'none',
  'blockedBy',
] as const;
export type Relationship = (typeof relationships)[number];

type Intention = 'accepted' | 'rejected' | 'cancelled';

const PAGE = 100;
/** Same cap as 1.x: ten pages. */
const MAX_PAGES = 10;

export class SocialApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Addresses come from profiles and comms peers; anything else could rewrite the signed path. */
export function isAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

function segment(address: string): string {
  if (!isAddress(address)) {
    throw new Error(`Invalid address ${JSON.stringify(address)}`);
  }
  return address.toLowerCase();
}

const queryString = (query: Record<string, string | number>) =>
  Object.entries(query)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

export function createSocialApi(
  baseUrl: () => string,
  sign: Signer,
  fetchImpl: typeof fetch = timed(),
) {
  /** `null` for an empty (204) answer; every other answer wraps its payload in `{ data }`. */
  async function request<T>(
    method: string,
    path: string,
    options: { query?: Record<string, string | number>; body?: unknown } = {},
  ): Promise<T | null> {
    const query = options.query ? `?${queryString(options.query)}` : '';
    const url = `${baseUrl().replace(/\/+$/, '')}${path}${query}`;
    const headers: Record<string, string> = await sign(method, url);
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetchImpl(url, {
      method,
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    if (response.status === 204) {
      return null;
    }
    const text = await response.text();
    if (!response.ok) {
      let reason = text;
      try {
        const error = JSON.parse(text) as { message?: string; error?: string };
        reason = error.message ?? error.error ?? text;
      } catch {}
      throw new SocialApiError(
        response.status,
        `${method} ${path} answered ${response.status}: ${reason}`,
      );
    }
    return (JSON.parse(text) as { data: T }).data;
  }

  async function all<T>(
    path: string,
    query: Record<string, string> = {},
  ): Promise<T[]> {
    const results: T[] = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const data = await request<{ results: T[]; total?: number }>(
        'GET',
        path,
        {
          query: { ...query, limit: PAGE, offset: page * PAGE },
        },
      );
      const items = data?.results ?? [];
      results.push(...items);
      if (items.length < PAGE || results.length >= (data?.total ?? Infinity)) {
        break;
      }
    }
    return results;
  }

  const update = async (address: string, intention: Intention) => {
    await request('PATCH', `/v1/friendship-requests/${segment(address)}`, {
      body: { intention },
    });
  };

  return {
    async relationship(address: string): Promise<Relationship> {
      const data = await request<{ status: number }>(
        'GET',
        `/v1/users/${segment(address)}/friendship-status`,
      );
      if (
        !data ||
        !Number.isInteger(data.status) ||
        !relationships[data.status]
      ) {
        throw new Error('Invalid friendship status');
      }
      return relationships[data.status];
    },
    mutual: (address: string) =>
      request<{ results: AddressEntry[]; total: number }>(
        'GET',
        `/v2/users/${segment(address)}/mutual-friends`,
        { query: { limit: 3, offset: 0 } },
      ),
    mutes: () => all<AddressEntry>('/v1/mutes'),
    async setMuted(address: string, muted: boolean) {
      await request(muted ? 'POST' : 'DELETE', '/v1/mutes', {
        body: { muted_address: segment(address) },
      });
    },
    async block(address: string) {
      await request('POST', '/v1/blocks', {
        body: { address: segment(address) },
      });
    },
    async unfriend(address: string) {
      await request('DELETE', `/v1/friends/${segment(address)}`);
    },
    friends: () => all<AddressEntry>('/v2/friends'),
    requests: (direction: 'received' | 'sent') =>
      all<RequestEntry>('/v2/friendship-requests', { direction }),
    blocks: () => all<AddressEntry>('/v2/blocks'),
    blockingStatus: async (): Promise<BlockingStatus> =>
      (await request<BlockingStatus>('GET', '/v1/blocking-status')) ?? {
        blockedUsers: [],
        blockedByUsers: [],
      },
    sendRequest: async (address: string) =>
      request<RequestEntry>('POST', '/v1/friendship-requests', {
        body: { address: segment(address) },
      }),
    accept: (address: string) => update(address, 'accepted'),
    reject: (address: string) => update(address, 'rejected'),
    cancel: (address: string) => update(address, 'cancelled'),
    unblock: async (address: string) => {
      await request('DELETE', `/v1/blocks/${segment(address)}`);
    },
  };
}

export type SocialApi = ReturnType<typeof createSocialApi>;
