import { core } from '../core';
import type { Rarity } from '@dcl/ui-native';
import { contentsUrl, entitiesUrl } from '../backpack/catalog';
import { DEFAULT_EMOTES, emoteIdOf } from '../backpack/emotes';
import type { EquippedItem } from './types';

type Document = {
  avatars?: { avatar?: { wearables?: string[]; emotes?: unknown[] } }[];
};

type Entity = {
  pointers?: string[];
  metadata?: { name?: string; rarity?: string; thumbnail?: string; data?: { category?: string } };
  content?: { file: string; hash: string }[];
};

const emoteUrn = (raw: unknown): string => {
  const urn = typeof raw === 'string' ? raw : (raw as { urn?: string })?.urn;
  if (!urn) {
    return '';
  }
  return urn.startsWith('urn') ? urn : `urn:decentraland:off-chain:base-emotes:${emoteIdOf(urn)}`;
};

const thumbnailUrl = (entity: Entity): string | undefined => {
  const file = entity.metadata?.thumbnail;
  const hash = entity.content?.find(entry => entry.file === file)?.hash;
  if (!hash) {
    return entity.metadata?.thumbnail?.startsWith('http')
      ? entity.metadata.thumbnail
      : undefined;
  }
  return `${contentsUrl()}${hash}`;
};

async function wearablesOf(address: string): Promise<string[]> {
  const response = await fetch(`${core().urls().peerLambdas}profiles/${address}`);
  if (!response.ok) {
    return [];
  }
  const document = (await response.json()) as Document;
  return document.avatars?.[0]?.avatar?.wearables ?? [];
}

async function emotesOf(address: string): Promise<string[]> {
  const response = await fetch(`${core().urls().peerLambdas}profiles/${address}`);
  if (!response.ok) {
    return [];
  }
  const document = (await response.json()) as Document;
  return (document.avatars?.[0]?.avatar?.emotes ?? []).map(emoteUrn).filter(Boolean);
}

/** The catalog entries of `urns`, as the engine's `fetch_wearables` resolves them. */
async function entitiesOf(urns: string[]): Promise<Map<string, Entity>> {
  const byUrn = new Map<string, Entity>();
  if (urns.length === 0) {
    return byUrn;
  }
  const query = urns.map(urn => `pointers=${encodeURIComponent(urn)}`).join('&');
  const response = await fetch(`${entitiesUrl()}?${query}`);
  if (!response.ok) {
    return byUrn;
  }
  for (const entity of (await response.json()) as Entity[]) {
    const pointer = entity.pointers?.[0];
    if (pointer) {
      byUrn.set(pointer, entity);
    }
  }
  return byUrn;
}

/**
 * What another player has on, resolved like 1.x did: the profile document's `avatar.wearables`
 * and `avatar.emotes` through the content server's entity definitions.
 */
export async function equippedOf(address: string): Promise<EquippedItem[]> {
  const [wearables, emotes] = await Promise.all([wearablesOf(address), emotesOf(address)]);
  const entities = await entitiesOf([...wearables, ...emotes]);
  const items: EquippedItem[] = [];
  for (const urn of wearables) {
    const entity = entities.get(urn);
    if (entity) {
      items.push({
        id: urn,
        name: entity.metadata?.name ?? urn,
        rarity: (entity.metadata?.rarity ?? 'base') as Rarity,
        thumbnail: thumbnailUrl(entity),
        category: entity.metadata?.data?.category,
        isEmote: false,
      });
    }
  }
  for (const urn of emotes) {
    const entity = entities.get(urn);
    const base = DEFAULT_EMOTES.find(item => item.urn === urn);
    items.push({
      id: urn,
      name: entity?.metadata?.name ?? base?.name ?? urn,
      rarity: (entity?.metadata?.rarity ?? base?.rarity ?? 'base') as Rarity,
      thumbnail: entity ? thumbnailUrl(entity) : base?.thumbnail,
      category: 'emote',
      isEmote: true,
    });
  }
  return items;
}
