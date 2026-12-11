import { useEffect, useState } from 'react';
import { getJson } from './api';
import { core } from '../core';
import { onCoreEvents } from '../core/events';
import type { SeasonalSkin } from '../core/native';

/** The active season, `undefined` while the remote flags load or when none is set. */
export function useSeasonalSkin(): SeasonalSkin | undefined {
  const [skin, setSkin] = useState(() => core().seasonalSkin());
  useEffect(() => {
    setSkin(core().seasonalSkin());
    return onCoreEvents({ flagsLoaded: () => setSkin(core().seasonalSkin()) });
  }, []);
  return skin;
}

export type SeasonNames = Record<string, string>;

const names = new Map<string, Promise<SeasonNames>>();

/** The season category's names by language, from the season's folder; `undefined` until loaded
 * or when the file is missing or malformed. Fetched once per URL. */
export function useSeasonNames(
  url: string | undefined,
): SeasonNames | undefined {
  const [value, setValue] = useState<SeasonNames>();
  useEffect(() => {
    if (!url) {
      setValue(undefined);
      return;
    }
    let live = true;
    if (!names.has(url)) {
      names.set(url, getJson(url, fetch).then(parseSeasonNames));
    }
    names
      .get(url)!
      .then(found => live && setValue(found))
      .catch(() => names.delete(url));
    return () => {
      live = false;
    };
  }, [url]);
  return value;
}

/** Only string values survive: a bad entry falls back like a missing one. */
export function parseSeasonNames(payload: unknown): SeasonNames {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('season names: not an object');
  }
  return Object.fromEntries(
    Object.entries(payload).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && entry[1].trim() !== '',
    ),
  );
}

/** The app language's name, then its base language's, then English, then the season key. */
export function seasonName(
  key: string,
  found: SeasonNames | undefined,
  locale: string,
): string {
  return (
    found?.[locale] ??
    found?.[locale.split('_')[0]] ??
    found?.en ??
    key
  ).trim();
}
