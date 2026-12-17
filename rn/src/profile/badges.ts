import { core } from '../core';
import { destinationsUrl, parsePlaces, type Place } from '../discover/api';

const badgesApi = () => core().urls().host.replace('://', '://badges.');
export const CATEGORIES = [
  'All',
  'Explorer',
  'Collector',
  'Creator',
  'Socializer',
  'Builder',
  'Scene',
] as const;
export type Category = (typeof CATEGORIES)[number];
type Art = { '2d': { normal: string } };
export type Tier = {
  tierName: string;
  description: string;
  criteria: { steps: number };
  assets: Art;
};
type Owner = { kind: 'land' | 'name'; key: string };
type Definition = {
  id: string;
  name: string;
  description: string;
  imageUrl: string;
};
type Progress = {
  id: string;
  name: string;
  description: string;
  category: string;
  assets: Art;
  completedAt: string | number | null;
  progress: {
    stepsDone: number;
    nextStepsTarget: number | null;
    lastCompletedTierAt?: string | number | null;
  };
  scene?: { owner: Owner };
  hidden?: boolean;
};
export type Achievement = {
  id: string;
  name: string;
  description: string;
  category: string;
  image: string;
  earned: boolean;
  date: number;
  steps: number;
  tiers: Tier[];
  next?: Tier;
  owner?: Owner;
};
export type SceneGroup = {
  owner: Owner;
  place?: Place;
  badges: Achievement[];
  incomplete?: boolean;
};

async function get<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Badges: HTTP ${response.status}`);
  return response.json();
}

export async function loadBadges(
  address: string,
  signal: AbortSignal,
): Promise<Achievement[]> {
  const [user, catalog] = await Promise.all([
    get<{ data: { achieved: Progress[]; notAchieved: Progress[] } }>(
      `${badgesApi()}/users/${encodeURIComponent(
        address,
      )}/badges?includeNotAchieved=true`,
      signal,
    ),
    get<{ data: { id: string; tiers?: Tier[] }[] }>(
      `${badgesApi()}/badges`,
      signal,
    ),
  ]);
  const tiersById = new Map(catalog.data.map(b => [b.id, b.tiers ?? []]));
  const { achieved, notAchieved } = user.data;
  return [...achieved, ...notAchieved].flatMap((badge, index) => {
    if (badge.hidden) return [];
    const tiers = tiersById.get(badge.id) ?? [];
    const progress = badge.progress;
    return [
      {
        id: badge.id,
        name: badge.name,
        description: badge.description,
        image: badge.assets['2d'].normal,
        category: badge.category,
        earned: index < achieved.length,
        date: Number(badge.completedAt ?? progress.lastCompletedTierAt) || 0,
        steps: progress.stepsDone,
        tiers,
        next: tiers.find(
          tier => tier.criteria.steps === progress.nextStepsTarget,
        ),
        owner: badge.scene?.owner,
      },
    ];
  });
}

/** Public player reads contain earned scene badges only. The owner catalog supplies locked ones. */
export async function loadScenes(
  badges: Achievement[],
  signal: AbortSignal,
): Promise<SceneGroup[]> {
  const groups = new Map<string, SceneGroup>();
  for (const badge of badges) {
    const owner = badge.owner;
    if (!owner) continue;
    const id = `${owner.kind}:${owner.key}`;
    const group = groups.get(id) ?? { owner, badges: [] as Achievement[] };
    if (!group.badges.some(item => item.id === badge.id))
      group.badges.push(badge);
    groups.set(id, group);
  }
  for (const group of groups.values()) {
    if (signal.aborted) return [];
    const { kind, key } = group.owner;
    const param = encodeURIComponent(key);
    const query =
      kind === 'land'
        ? `only_places=true&pointer=${param}`
        : `only_worlds=true&names=${param}&limit=1`;
    const [catalog, places] = await Promise.all([
      get<{ data: { badges: Definition[] } }>(
        `${badgesApi()}/owners/${kind}/${param}/badges`,
        signal,
      ).catch(() => null),
      get<unknown>(destinationsUrl(query), signal).catch(() => null),
    ]);
    group.place = parsePlaces(places).find(place =>
      kind === 'land'
        ? !place.world
        : place.world && place.location.toLowerCase() === key.toLowerCase(),
    );
    if (!catalog || !places) group.incomplete = true;
    if (!catalog) continue;
    const known = new Set(group.badges.map(b => b.id));
    for (const def of catalog.data.badges) {
      if (known.has(def.id)) continue;
      known.add(def.id);
      group.badges.push({
        id: def.id,
        name: def.name,
        description: def.description,
        image: def.imageUrl,
        category: 'Scene',
        owner: group.owner,
        earned: false,
        steps: 0,
        date: 0,
        tiers: [],
      });
    }
  }
  return Array.from(groups.values());
}
