import { useEffect, useState } from 'react';
import type { AvatarState } from '../core/native';
import type { Rarity } from '@dcl/ui-native';
import { contentsUrl, entitiesUrl, loadWearables } from '../backpack/catalog';
import type { Wearable } from '../backpack/catalog';
import { DEFAULT_EMOTES, emoteIdOf, withThumbnails } from '../backpack/emotes';
import type { Emote } from '../backpack/emotes';
import { useAvatar } from '../backpack/useAvatar';
import type { EquippedItem } from './types';

let wearables: Wearable[] | null = null;

/** The lambda ships ready-to-use URLs; a bare content hash still needs the content server. */
const thumbnailUrl = (thumbnail?: string): string | undefined =>
  thumbnail
    ? thumbnail.startsWith('http')
      ? thumbnail
      : `${contentsUrl()}${thumbnail}`
    : undefined;
let emotes: Emote[] | null = null;

/** Base emotes plus the owned ones the content server knows, thumbnails included. */
async function loadEmotes(): Promise<Emote[]> {
  if (emotes) {
    return emotes;
  }
  const base = DEFAULT_EMOTES.map(item => ({ ...item, id: emoteIdOf(item.urn) }));
  try {
    const response = await fetch(
      `${entitiesUrl()}?pointers=${base.map(item => item.urn).join('&pointers=')}`,
    );
    emotes = withThumbnails(base, await response.json());
  } catch {
    emotes = base;
  }
  return emotes;
}

async function resolve(state: AvatarState): Promise<EquippedItem[]> {
  wearables = wearables ?? (await loadWearables());
  const owned = await loadEmotes();
  const byWearable = new Map(wearables.map(item => [item.id, item]));
  const byEmote = new Map(owned.map(item => [item.urn, item]));
  const items: EquippedItem[] = [];
  for (const urn of state.wearables) {
    const item = byWearable.get(urn);
    if (item) {
      items.push({
        id: item.id,
        name: item.name,
        rarity: item.rarity as Rarity,
        thumbnail: thumbnailUrl(item.thumbnail),
        category: item.category,
        isEmote: false,
      });
    }
  }
  for (const urn of state.emotes) {
    const item = byEmote.get(urn);
    if (item) {
      items.push({
        id: item.urn,
        name: item.name,
        rarity: (item.rarity ?? 'base') as Rarity,
        thumbnail: item.thumbnail,
        category: 'emote',
        isEmote: true,
      });
    }
  }
  return items;
}

/**
 * The equipped wearables and emotes, resolved against the backpack catalog. The core only reports
 * an avatar once the engine has one, so this stays empty until that event arrives.
 */
export function useEquipped(): EquippedItem[] {
  const avatar = useAvatar();
  const [items, setItems] = useState<EquippedItem[]>([]);
  useEffect(() => {
    let live = true;
    if (!avatar) {
      setItems([]);
      return;
    }
    resolve(avatar).then(
      found => {
        if (live) {
          setItems(found);
        }
      },
      () => live && setItems([]),
    );
    return () => {
      live = false;
    };
  }, [avatar]);
  return items;
}
