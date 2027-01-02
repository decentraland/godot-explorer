import { core } from '../core';
import { Control } from '../core/native';
import type { AvatarState } from '../core/native';

const PRESET_COUNT = 12;

/** What an avatar looks like: everything but its emotes. */
export type Look = Omit<AvatarState, 'emotes'>;

export type PresetAvatar = Look & { id: string; thumbnail: string };

type PeerAvatar = {
  bodyShape?: string;
  wearables?: string[];
  skin?: { color?: { r: number; g: number; b: number } };
  hair?: { color?: { r: number; g: number; b: number } };
  eyes?: { color?: { r: number; g: number; b: number } };
  snapshots?: { body?: string };
};

type PeerProfile = { baseUrl?: string; avatars?: { avatar?: PeerAvatar }[] };

const hex = (c?: { r: number; g: number; b: number }): string =>
  c
    ? `#${[c.r, c.g, c.b]
        .map(v =>
          Math.round(v * 255)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')}`
    : '#000000';

async function read(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

/** From the registry, which follows every catalyst: one of them alone can be missing the stock
 * profiles. Asked one by one because its reply carries no ids and comes in its own order. */
async function readProfile(id: string): Promise<PeerProfile> {
  const urls = core().urls();
  try {
    const entries = (await read(urls.assetBundleRegistryProfiles, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [id] }),
    })) as PeerProfile[];
    if (entries[0]) {
      return entries[0];
    }
  } catch {
    // The catalyst may still have it.
  }
  return (await read(`${urls.peerLambdas}profiles/${id}`)) as PeerProfile;
}

/** The stock profiles ("default1".."default12") the lobby's preset carousel shows, same as
 * `godot/src/ui/components/atoms/controls/preset_avatar_card/preset_avatar_card.gd`. Never
 * throws: a single bad/unreachable preset resolves to null instead of failing the whole batch. */
async function fetchPreset(id: string): Promise<PresetAvatar | null> {
  try {
    const profile = await readProfile(id);
    const avatar = profile.avatars?.[0]?.avatar;
    const body = avatar?.snapshots?.body;
    if (!avatar || !body) {
      return null;
    }
    const thumbnail = body.startsWith('http')
      ? body
      : `${profile.baseUrl ?? core().urls().peerContent}contents/${body}`;
    return {
      id,
      thumbnail,
      bodyShape: avatar.bodyShape ?? '',
      wearables: avatar.wearables ?? [],
      skin: hex(avatar.skin?.color),
      hair: hex(avatar.hair?.color),
      eyes: hex(avatar.eyes?.color),
    };
  } catch {
    return null;
  }
}

/** Fetches the 12 stock presets in parallel; drops any that fail instead of failing the whole set. */
export async function fetchPresetAvatars(): Promise<PresetAvatar[]> {
  const ids = Array.from({ length: PRESET_COUNT }, (_, i) => `default${i + 1}`);
  const results = await Promise.all(ids.map(fetchPreset));
  return results.filter((p): p is PresetAvatar => p !== null);
}

/** The look as one edit: the engine draws the result only. */
export function applyLook(look: Look): void {
  core().control(
    new Control.SetLook({
      bodyShape: look.bodyShape,
      wearables: look.wearables,
      skin: look.skin,
      hair: look.hair,
      eyes: look.eyes,
    }),
  );
}
