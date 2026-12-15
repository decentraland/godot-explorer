import { setCoreForTests, type CoreApi } from '../src/core';
import { createMockPlacesWithoutNotifications } from '../src/core/mock/places';
import { Vote } from '../src/core/native';
import { forgetAll, remember } from '../src/discover/catalog';
import { createCoreDiscoverApi } from '../src/discover/coreApi';
import { toPlace } from '../src/discover/corePlace';
import { createMockApi } from '../src/discover/mockApi';
import { toggleEventReminder } from '../src/discover/reminders';

const URLS = {
  mainRealm: 'https://realm.test/main',
  worldsContentServer: 'https://worlds.test/world/',
};

let calls: Array<[string, unknown[]]> = [];
const spy = <T extends (...args: never[]) => unknown>(name: string, fn: T) =>
  ((...args: unknown[]) => {
    calls.push([name, args]);
    return fn(...(args as never[]));
  }) as unknown as T;

function install(over: Partial<CoreApi> = {}) {
  const places = createMockPlacesWithoutNotifications();
  const core = {
    ...places,
    urls: () => URLS,
    eventUrl: (id: string) => `https://events.test/${id}`,
    setFavorite: spy('setFavorite', places.setFavorite),
    vote: spy('vote', places.vote),
    setEventReminder: spy('setEventReminder', places.setEventReminder),
    ...over,
  } as unknown as CoreApi;
  setCoreForTests(core);
  return createCoreDiscoverApi(createMockApi());
}

beforeEach(() => {
  calls = [];
  forgetAll();
});
afterEach(() => setCoreForTests(undefined));

describe('discover core api', () => {
  it('loads My Places by the signed-in address, as the 1.x rail did', async () => {
    const seen: string[] = [];
    const real = global.fetch;
    global.fetch = (async (url: string) => {
      seen.push(url);
      return {
        ok: true,
        json: async () => ({ data: [{ id: 'mine', title: 'My place' }] }),
      };
    }) as unknown as typeof fetch;
    const api = install({
      address: () => '0xabc',
      urls: () => ({
        ...URLS,
        destinationsApi: 'https://bff.test/destinations',
      }),
    } as Partial<CoreApi>);
    const page = await api.places('mine', 0);
    global.fetch = real;
    expect(page.items.map(p => p.id)).toEqual(['mine']);
    expect(seen[0]).toContain('bff.test/destinations/?');
    expect(seen[0]).toContain('owner=0xabc');
    expect(seen[0]).not.toContain('sdk=');
  });

  it('has no My Places without an address', async () => {
    const api = install({ address: () => '' } as Partial<CoreApi>);
    expect((await api.places('mine', 0)).items).toEqual([]);
  });

  it('sends favorite and vote to the core', async () => {
    const api = install();
    await api.setFavorite('genesis', true);
    await api.setVote('genesis', 'dislike');
    await api.setVote('genesis', null);
    expect(calls).toEqual([
      ['setFavorite', ['genesis', true, false]],
      ['vote', ['genesis', Vote.Down, false]],
      ['vote', ['genesis', Vote.None, false]],
    ]);
  });

  it('flags worlds it has already shown', async () => {
    const api = install();
    const [world] = await api.places('popular', 0).then(page => page.items);
    remember({ places: [{ ...world, id: 'world', world: true }] });
    await api.setFavorite('world', true);
    expect(calls[0]).toEqual(['setFavorite', ['world', true, true]]);
  });

  it('reads the user state of a place', async () => {
    const api = install();
    await api.setFavorite('genesis', true);
    await api.setVote('genesis', 'like');
    expect(await api.placeDetail('genesis')).toMatchObject({
      favorite: true,
      vote: 'like',
    });
  });

  it('reads the user state of a world as a world', async () => {
    const api = install({
      placeUserState: spy('placeUserState', async () => undefined),
    });
    await api.placeDetail('world');
    expect(calls).toEqual([['placeUserState', ['world', true]]]);
  });

  it('keeps the base detail when the service does not know the place', async () => {
    const api = install({ placeUserState: async () => undefined });
    expect((await api.placeDetail('genesis')).favorite).toBe(false);
    const failing = install({
      placeUserState: async () => {
        throw new Error('offline');
      },
    });
    expect((await failing.placeDetail('genesis')).place.id).toBe('genesis');
  });

  it('lists and searches favorites', async () => {
    const api = install();
    await api.setFavorite('genesis', true);
    await api.setFavorite('meta', true);
    const page = await api.places('favorites', 0);
    expect(page.items.map(p => p.id)).toEqual(['genesis', 'meta']);
    expect(page.hasMore).toBe(false);
    const found = await api.search('meta');
    expect(found.favorites.map(p => p.id)).toEqual(['meta']);
  });

  it('keeps public rails on the base api', async () => {
    const page = await install().places('popular', 0);
    expect(page.items.length).toBeGreaterThan(0);
  });

  it('sets and clears event reminders', async () => {
    const api = install();
    await api.setReminder('ev1', true);
    await api.setReminder('ev1', false);
    expect(calls).toEqual([
      ['setEventReminder', ['ev1', true]],
      ['setEventReminder', ['ev1', false]],
    ]);
  });

  it('propagates failures so the sheet can roll back', async () => {
    const api = install({
      setFavorite: async () => {
        throw new Error('denied');
      },
    });
    await expect(api.setFavorite('genesis', true)).rejects.toThrow('denied');
  });
});

describe('toPlace', () => {
  const base = {
    id: 'p',
    title: 'T',
    creator: 'C',
    image: 'i',
    users: 3,
    world: false,
    worldName: '',
    basePosition: '-12,40',
    categories: [],
  };

  it('maps a parcel onto the main realm', () => {
    install();
    expect(toPlace({ ...base, likeRate: 0.5 })).toMatchObject({
      location: '-12,40',
      realm: URLS.mainRealm,
      x: -12,
      y: 40,
      likeRate: 0.5,
      categories: undefined,
    });
  });

  it('maps a world onto its realm from the core urls', () => {
    install();
    expect(
      toPlace({ ...base, world: true, worldName: 'Foo.dcl.eth' }),
    ).toMatchObject({
      location: 'Foo.dcl.eth',
      realm: 'https://worlds.test/world/foo.dcl.eth',
      x: 0,
      likeRate: null,
    });
  });
});

describe('places mock', () => {
  it('serves the credits balance and ignores unknown places', async () => {
    const mock = createMockPlacesWithoutNotifications();
    expect((await mock.creditsBalance()).credits).toBeGreaterThan(0n);
    expect(await mock.placeUserState('nope', false)).toBeUndefined();
  });
  it('shows REMINDER SET again when the event sheet is reopened', async () => {
    const api = install();
    const [event] = await api.events();
    expect((await api.eventDetail(event.id)).reminder).toBe(false);

    await toggleEventReminder(api, event, true);
    expect(calls).toContainEqual(['setEventReminder', [event.id, true]]);
    expect((await api.eventDetail(event.id)).reminder).toBe(true);

    await toggleEventReminder(api, event, false);
    expect((await api.eventDetail(event.id)).reminder).toBe(false);
  });

  it('asks the service for the reminder, so it outlives the session', async () => {
    const api = install({ eventAttending: async () => true });
    const [event] = await api.events();
    forgetAll();
    expect((await api.eventDetail(event.id)).reminder).toBe(true);
  });

  it('falls back to what the session knows when the service cannot answer', async () => {
    const api = install({
      eventAttending: async () => {
        throw new Error('offline');
      },
    });
    const [event] = await api.events();
    expect((await api.eventDetail(event.id)).reminder).toBe(false);
    await toggleEventReminder(api, event, true);
    expect((await api.eventDetail(event.id)).reminder).toBe(true);
  });

  it('leaves the reminder as it was when the service refuses it', async () => {
    const api = install({
      setEventReminder: async () => {
        throw new Error('refused');
      },
    });
    const [event] = await api.events();
    await expect(toggleEventReminder(api, event, true)).rejects.toThrow();
    expect((await api.eventDetail(event.id)).reminder).toBe(false);
  });
});
