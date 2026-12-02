import { core } from '../core';

export const mainRealm = (): string => core().urls().mainRealm;
export const placesApi = (): string => core().urls().places;
export const eventsApi = (): string => core().urls().eventsApi;
export const destinationsApi = (): string => core().urls().destinationsApi;

export const featuredUrl = (): string =>
  `${placesApi()}?only_highlighted=true&limit=12&order_by=like_score`;
export const mostActiveUrl = (): string =>
  `${placesApi()}?limit=12&order_by=most_active&order=desc`;
export const liveEventsUrl = (): string => `${eventsApi()}?list=live&limit=10`;
export const upcomingEventsUrl = (): string =>
  `${eventsApi()}?list=upcoming&limit=10`;

/** What the Discover cards and the detail sheet show, whether it came from a place or an event. */
export type Place = {
  id: string;
  title: string;
  creator: string;
  image: string;
  users: number;
  likeRate: number | null;
  /** `x,y` for a parcel, or the world name. */
  location: string;
  /** Where Jump In goes: the realm URL and the parcel to spawn at. */
  realm: string;
  x: number;
  y: number;
  world?: boolean;
  description?: string;
  categories?: string[];
  /** ISO 8601 date of the last deploy. */
  deployedAt?: string;
  /** Parcels the scene covers, when the service lists them. */
  parcels?: number;
};

export type DiscoverEvent = {
  id: string;
  title: string;
  creator: string;
  image: string;
  live: boolean;
  trending: boolean;
  attendees: number;
  startsAt: number;
  place: Place;
  endsAt?: number;
  recurrence?: 'once' | 'daily' | 'weekly' | 'monthly';
  description?: string;
  /** Upcoming occurrences for the schedule rows of the expanded sheet. */
  schedule?: { start: number; end: number }[];
  featured?: boolean;
};

export const worldRealm = (name: string): string =>
  `${core().urls().worldsContentServer}${name.toLowerCase()}`;

const parseParcel = (position: string): [number, number] => {
  const [x, y] = position.split(',').map(Number);
  return [isFinite(x) ? x : 0, isFinite(y) ? y : 0];
};

const str = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;
const num = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && isFinite(value) ? value : fallback;

type Raw = Record<string, unknown>;
const rows = (payload: unknown): Raw[] => {
  const data = (payload as { data?: unknown } | null)?.data;
  return Array.isArray(data)
    ? (data.filter(item => typeof item === 'object' && item !== null) as Raw[])
    : [];
};

export function parsePlaces(payload: unknown): Place[] {
  return rows(payload).flatMap(raw => {
    const id = str(raw.id);
    const title = str(raw.title);
    if (!id || !title) {
      return [];
    }
    const isWorld = raw.world === true;
    const worldName = str(raw.world_name);
    const position = str(raw.base_position);
    const [x, y] = isWorld ? [0, 0] : parseParcel(position);
    return [
      {
        id,
        title,
        creator: str(raw.contact_name) || str(raw.owner),
        image: str(raw.image),
        users: num(raw.user_count),
        likeRate: typeof raw.like_rate === 'number' ? raw.like_rate : null,
        location: isWorld ? worldName : position,
        realm: isWorld && worldName ? worldRealm(worldName) : mainRealm(),
        x,
        y,
        world: isWorld,
        description: str(raw.description) || undefined,
        categories: Array.isArray(raw.categories)
          ? raw.categories.filter((c): c is string => typeof c === 'string')
          : undefined,
        deployedAt: str(raw.deployed_at) || undefined,
        parcels: Array.isArray(raw.positions)
          ? raw.positions.length
          : undefined,
      },
    ];
  });
}

/** Most people in it first, then best rated, then the latest deploy. */
export const byActivity = (a: Place, b: Place): number =>
  b.users - a.users ||
  (b.likeRate ?? -1) - (a.likeRate ?? -1) ||
  (b.deployedAt ?? '').localeCompare(a.deployedAt ?? '');

/** The tag content ops put on the Game Jam places; no place carrying it hides the carousel. */
export const GAME_JAM_TAG = 'game-jam';

export const taggedPlacesUrl = (tag: string, offset: number, ios: boolean) =>
  `${destinationsApi()}/?offset=${offset}&tag=${tag}&sdk=7${
    ios ? '&tag=allowed_ios' : ''
  }`;

const recurrenceOf = (raw: Raw): NonNullable<DiscoverEvent['recurrence']> => {
  const frequency = str(raw.recurrent_frequency).toLowerCase();
  return raw.recurrent === true &&
    (frequency === 'daily' || frequency === 'monthly')
    ? frequency
    : raw.recurrent === true
    ? 'weekly'
    : 'once';
};

export function parseEvents(payload: unknown): DiscoverEvent[] {
  return rows(payload).flatMap(raw => {
    const id = str(raw.id);
    const title = str(raw.name);
    if (!id || !title) {
      return [];
    }
    const attendees = num(raw.total_attendees);
    const world = raw.world === true;
    return [
      {
        id,
        title,
        creator: str(raw.user_name),
        image: str(raw.image),
        live: raw.live === true,
        trending: raw.trending === true,
        attendees,
        startsAt: Date.parse(str(raw.start_at)) || 0,
        endsAt: Date.parse(str(raw.finish_at)) || undefined,
        recurrence: recurrenceOf(raw),
        description: str(raw.description) || undefined,
        place: {
          id,
          title,
          creator: str(raw.user_name),
          image: str(raw.image),
          users: attendees,
          likeRate: null,
          location: world ? str(raw.server) : `${num(raw.x)},${num(raw.y)}`,
          realm:
            world && str(raw.server)
              ? worldRealm(str(raw.server))
              : mainRealm(),
          x: world ? 0 : num(raw.x),
          y: world ? 0 : num(raw.y),
          world,
        },
      },
    ];
  });
}

export async function getJson(
  url: string,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`${url} responded ${response.status}`);
  }
  return response.json();
}

/** The Game Jam places, busiest first; a failed request leaves the carousel hidden. */
export async function fetchGameJam(
  fetchImpl: typeof fetch = fetch,
  ios = false,
): Promise<Place[]> {
  try {
    const payload = await getJson(
      taggedPlacesUrl(GAME_JAM_TAG, 0, ios),
      fetchImpl,
    );
    return parsePlaces(
      Array.isArray(payload) ? { data: payload } : payload,
    ).sort(byActivity);
  } catch {
    return [];
  }
}

export type DiscoverData = {
  featured: Place[];
  events: DiscoverEvent[];
  mostActive: Place[];
};

/** Live events first, then the upcoming ones; a missing events service doesn't fail the page. */
export async function fetchDiscover(
  fetchImpl: typeof fetch = fetch,
): Promise<DiscoverData> {
  const [featured, mostActive, live, upcoming] = await Promise.all([
    getJson(featuredUrl(), fetchImpl),
    getJson(mostActiveUrl(), fetchImpl),
    getJson(liveEventsUrl(), fetchImpl).catch(() => null),
    getJson(upcomingEventsUrl(), fetchImpl).catch(() => null),
  ]);
  return {
    featured: parsePlaces(featured),
    mostActive: parsePlaces(mostActive),
    events: [...parseEvents(live), ...parseEvents(upcoming)],
  };
}
