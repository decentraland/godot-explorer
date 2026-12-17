import { core } from '../core';
import type { Rarity } from '@dcl/ui-native';
import { contentsUrl, entitiesUrl, loadWearables } from '../backpack/catalog';
import type { Wearable } from '../backpack/catalog';
import { DEFAULT_EMOTES, emoteIdOf, withThumbnails } from '../backpack/emotes';
import type { Emote } from '../backpack/emotes';
import type { EquippedItem } from './types';

type Document = {
  avatars?: { avatar?: { wearables?: string[]; emotes?: unknown[] } }[];
};

type Entity = {
  pointers?: string[];
  metadata?: { name?: string; rarity?: string; thumbnail?: string; data?: { category?: string } };
  content?: { file: string; hash: string }[];
};

/** How many pointers one `/entities/active` call takes: a full look is ~50 urns. */
const POINTERS_PER_REQUEST = 20;

const emoteUrn = (raw: unknown): string => {
  const urn = typeof raw === 'string' ? raw : (raw as { urn?: string })?.urn;
  if (!urn) {
    return '';
  }
  return urn.startsWith('urn') ? urn : `urn:decentraland:off-chain:base-emotes:${emoteIdOf(urn)}`;
};

const thumbnailUrl = (thumbnail?: string): string | undefined => {
  if (!thumbnail) {
    return undefined;
  }
  return thumbnail.startsWith('http') ? thumbnail : `${contentsUrl()}${thumbnail}`;
};

const entityThumbnail = (entity: Entity): string | undefined => {
  const file = entity.metadata?.thumbnail;
  const hash = entity.content?.find(entry => entry.file === file)?.hash;
  return hash
    ? `${contentsUrl()}${hash}`
    : thumbnailUrl(entity.metadata?.thumbnail);
};

async function avatarOf(address: string): Promise<{ wearables: string[]; emotes: string[] }> {
  const response = await fetch(
    `${core().urls().peerLambdas}profiles/${encodeURIComponent(address)}`,
  );
  if (!response.ok) {
    return { wearables: [], emotes: [] };
  }
  const document = (await response.json()) as Document;
  const avatar = document.avatars?.[0]?.avatar;
  return {
    wearables: avatar?.wearables ?? [],
    emotes: (avatar?.emotes ?? []).map(emoteUrn).filter(Boolean),
  };
}

/** Catalyst indexes the collection item, not its individual NFT token. */
export const itemPointer = (urn: string) =>
  urn.replace(/^(urn:decentraland:[^:]+:collections-v2:[^:]+:\d+):\d+$/i, '$1');

/** The catalog entries of `urns`, as the engine's `fetch_wearables` resolves them. */
async function entitiesOf(urns: string[]): Promise<Map<string, Entity>> {
  const byUrn = new Map<string, Entity>();
  for (let at = 0; at < urns.length; at += POINTERS_PER_REQUEST) {
    // `/entities/active` answers a POST with the pointers in the body; a GET is rejected with
    // "Unrecognized type: active", which left every collected item without its name or picture.
    const response = await fetch(entitiesUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pointers: urns.slice(at, at + POINTERS_PER_REQUEST) }),
    }).catch(() => null);
    if (!response?.ok) {
      continue;
    }
    for (const entity of (await response.json()) as Entity[]) {
      const pointer = entity.pointers?.[0];
      if (pointer) {
        byUrn.set(pointer.toLowerCase(), entity);
      }
    }
  }
  return byUrn;
}

/** The base wearables and emotes the core knows: they are not entities, so the server has no
 * entry for them, and dropping them left the card with only the collected items on. */
async function baseWearables(): Promise<Map<string, Wearable>> {
  const catalog = await loadWearables().catch(() => [] as Wearable[]);
  return new Map(catalog.map(item => [item.id.toLowerCase(), item]));
}

async function baseEmotes(): Promise<Emote[]> {
  const base = DEFAULT_EMOTES.map(item => ({ ...item, id: emoteIdOf(item.urn) }));
  const response = await fetch(entitiesUrl(), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pointers: base.map(item => item.urn) }),
  }).catch(() => null);
  return response?.ok ? withThumbnails(base, await response.json()) : base;
}

/**
 * What another player has on, resolved like 1.x did: the profile document's `avatar.wearables`
 * and `avatar.emotes` through the content server's entity definitions, with the base items the
 * core's catalog knows filling the gaps.
 */
export async function equippedOf(address: string): Promise<EquippedItem[]> {
  const { wearables, emotes } = await avatarOf(address);
  const [byWearable, byEmote] = await Promise.all([baseWearables(), baseEmotes()]);
  const baseUrns = new Set([
    ...byWearable.keys(),
    ...DEFAULT_EMOTES.map(item => item.urn.toLowerCase()),
  ]);
  const collected = [...wearables, ...emotes].filter(
    urn => !baseUrns.has(urn.toLowerCase()),
  );
  const entities = await entitiesOf([...new Set(collected.map(itemPointer))]);
  const items: EquippedItem[] = [];
  for (const urn of wearables) {
    const key = urn.toLowerCase();
    const base = byWearable.get(key);
    const entity = entities.get(itemPointer(key));
    if (!base && !entity) {
      continue;
    }
    items.push({
      id: urn,
      name: base?.name ?? entity?.metadata?.name ?? urn,
      rarity: ((base?.rarity ?? entity?.metadata?.rarity) ?? 'base') as Rarity,
      thumbnail: base ? thumbnailUrl(base.thumbnail) : entityThumbnail(entity!),
      category: base?.category ?? entity?.metadata?.data?.category,
      isEmote: false,
    });
  }
  for (const urn of emotes) {
    const key = urn.toLowerCase();
    const base = byEmote.find(item => item.urn.toLowerCase() === key);
    const entity = entities.get(itemPointer(key));
    if (!base && !entity) {
      continue;
    }
    items.push({
      id: urn,
      name: entity?.metadata?.name ?? base?.name ?? urn,
      rarity: ((entity?.metadata?.rarity ?? base?.rarity) ?? 'base') as Rarity,
      thumbnail: entity ? entityThumbnail(entity) : base?.thumbnail,
      category: 'emote',
      isEmote: true,
    });
  }
  return items;
}
