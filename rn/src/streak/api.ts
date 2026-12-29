import { createContext, useContext } from 'react';
import { coreAddEmailApi } from '../addEmail/api';
import { contentsUrl, entitiesUrl } from '../backpack/catalog';
import { core } from '../core';
import {
  ClaimFailure,
  StreakDebugAction,
  type StreakModal,
  type StreakView,
} from '../core/native';

export type StreakClaimResult = 'granted' | 'network' | 'failed';

export interface StreakApi {
  /** The Discover widget; `null` without a signed-in account. */
  view(): StreakView | null;
  /** The modal the widget opens. */
  modal(): StreakModal | null;
  /** A Discover landing's celebration or reminder; each shows once. */
  landing(): StreakModal | null;
  /** Gives the landing modal back when it never reached the screen. */
  requeueLanding(): void;
  claim(): Promise<StreakClaimResult>;
  /** A guest has to add an email before claiming. */
  needsEmail(): Promise<boolean>;
  /** Thumbnail URLs of the reward wearables, by urn. */
  thumbnails(urns: string[]): Promise<Record<string, string>>;
}

const attempt = <T>(call: () => T): T | null => {
  try {
    return call();
  } catch {
    return null;
  }
};

type Entity = {
  pointers?: string[];
  content?: { file: string; hash: string }[];
  metadata?: { thumbnail?: string };
};

const thumbs = new Map<string, string>();

async function fetchThumbnails(
  urns: string[],
): Promise<Record<string, string>> {
  const missing = urns.filter(urn => !thumbs.has(urn));
  if (missing.length) {
    const response = await fetch(entitiesUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pointers: missing }),
    });
    const entities: unknown = response.ok ? await response.json() : [];
    for (const entity of Array.isArray(entities)
      ? (entities as Entity[])
      : []) {
      const file = entity.metadata?.thumbnail;
      const hash = entity.content?.find(entry => entry.file === file)?.hash;
      const urn = entity.pointers?.[0]?.toLowerCase();
      if (hash && urn) {
        thumbs.set(urn, contentsUrl() + hash);
      }
    }
  }
  return Object.fromEntries(
    urns.flatMap(urn => {
      const url = thumbs.get(urn.toLowerCase());
      return url ? [[urn, url]] : [];
    }),
  );
}

export const coreStreakApi: StreakApi = {
  view: () => attempt(() => core().streakView()),
  modal: () => attempt(() => core().streakModal()),
  landing: () => attempt(() => core().streakLandingModal()) ?? null,
  requeueLanding: () => {
    attempt(() => core().streakRequeueLanding());
  },
  claim: async () => {
    try {
      const failure = await core().streakClaim();
      if (failure === undefined) {
        return 'granted';
      }
      return failure === ClaimFailure.Network ? 'network' : 'failed';
    } catch {
      return 'failed';
    }
  },
  needsEmail: coreAddEmailApi.needsEmail,
  thumbnails: fetchThumbnails,
};

/** Settings › Dev Tools. */
export function streakDebug(action: StreakDebugAction): void {
  attempt(() => core().streakDebug(action));
}

const StreakApiContext = createContext<StreakApi>(coreStreakApi);

export const StreakApiProvider = StreakApiContext.Provider;

export const useStreakApi = (): StreakApi => useContext(StreakApiContext);
