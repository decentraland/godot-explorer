/** Names and faces for the addresses the social service answers with, from the asset-bundle-registry. */
import { timed } from './http';

export type SocialProfile = {
  /** Lowercase hex with `0x`. */
  address: string;
  name: string;
  claimed: boolean;
  /** Face snapshot URL; empty when unknown. */
  picture: string;
};

const MAX_PER_REQUEST = 100;
const CACHE_TTL_MS = 5 * 60 * 1000;

type RegistryAvatar = {
  ethAddress?: string;
  userId?: string;
  name?: string;
  unclaimedName?: string;
  hasClaimedName?: boolean;
  avatar?: { snapshots?: { face256?: string } };
};

/** The short-address placeholder the HUD also uses, so an outage degrades names, not friends. */
export function unresolved(address: string): SocialProfile {
  return {
    address: address.toLowerCase(),
    name: address.slice(0, 6),
    claimed: false,
    picture: '',
  };
}

function toProfile(avatar: RegistryAvatar): SocialProfile | null {
  const address = (avatar.ethAddress ?? avatar.userId)?.toLowerCase();
  if (!address) {
    return null;
  }
  return {
    address,
    name: avatar.name || avatar.unclaimedName || unresolved(address).name,
    claimed: avatar.hasClaimedName === true,
    picture: avatar.avatar?.snapshots?.face256 ?? '',
  };
}

export function createProfileResolver(
  url: () => string,
  fetchImpl: typeof fetch = timed(),
  now: () => number = Date.now,
) {
  const cache = new Map<string, { profile: SocialProfile; at: number }>();

  async function fetchChunk(ids: string[]): Promise<SocialProfile[]> {
    const response = await fetchImpl(url(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    if (!response.ok) {
      throw new Error(`POST ${url()} answered ${response.status}`);
    }
    const body = (await response.json()) as { avatars?: RegistryAvatar[] }[];
    return body.flatMap(entry => {
      const profile = entry.avatars?.[0] && toProfile(entry.avatars[0]);
      return profile ? [profile] : [];
    });
  }

  /** One profile per address, in order. Only resolved profiles are cached, so misses are retried. */
  async function resolve(addresses: string[]): Promise<SocialProfile[]> {
    const keys = addresses.map(a => a.toLowerCase());
    const fresh = (key: string) => {
      const hit = cache.get(key);
      return hit && now() - hit.at < CACHE_TTL_MS ? hit.profile : undefined;
    };
    const missing = [...new Set(keys.filter(key => !fresh(key)))];
    const chunks: string[][] = [];
    for (let i = 0; i < missing.length; i += MAX_PER_REQUEST) {
      chunks.push(missing.slice(i, i + MAX_PER_REQUEST));
    }
    const results = await Promise.allSettled(chunks.map(fetchChunk));
    const at = now();
    for (const result of results) {
      if (result.status === 'fulfilled') {
        result.value.forEach(profile =>
          cache.set(profile.address, { profile, at }),
        );
      }
    }
    return keys.map(key => fresh(key) ?? unresolved(key));
  }

  return { resolve, clear: () => cache.clear() };
}

export type ProfileResolver = ReturnType<typeof createProfileResolver>;
