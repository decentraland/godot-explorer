import { setCoreForTests, type CoreApi } from '../src/core';
import type { Place } from '../src/discover/api';
import { GuestError } from '../src/menu/coreNotificationsApi';
import { coreSocialApi } from '../src/menu/coreSocialApi';
import type { FriendLocation } from '../src/social/locations';
import type { SocialProfile } from '../src/social/profiles';

const profile = (n: number, claimed = true): SocialProfile => ({
  address: `0x${String(n).padStart(40, '0')}`,
  name: `friend${n}`,
  claimed,
  picture: claimed ? `https://img.test/${n}` : '',
});
const [ANA, BEN, CAT, DAN, EVE, GUS] = [1, 2, 3, 4, 5, 7].map(n => profile(n));

const MAIN = 'https://realm.test/main';
const mockPlaceAt = (id: string, over: Partial<Place> = {}): Place => ({
  id,
  title: `Place ${id}`,
  creator: '',
  image: '',
  users: 0,
  likeRate: null,
  location: '1,1',
  realm: MAIN,
  x: 1,
  y: 1,
  ...over,
});

let mockSession: Record<string, unknown> | null;
jest.mock('../src/social', () => ({
  socialSession: () => mockSession,
  subscribeSocial: () => () => undefined,
  friendPlace: async (at: FriendLocation) =>
    at.kind === 'genesis'
      ? mockPlaceAt(at.x === 0 ? 'plaza' : 'far', { x: at.x, y: at.y })
      : mockPlaceAt('party', {
          realm: 'https://worlds.test/world/party.dcl.eth',
          world: true,
        }),
}));

const controls: unknown[] = [];
const entered: unknown[] = [];

beforeEach(() => {
  controls.length = 0;
  entered.length = 0;
  mockSession = {
    current: async () => ({
      friends: [ANA, BEN, CAT, { ...DAN, claimed: false }],
      received: [{ id: 'r', createdAt: 0, profile: EVE }],
      sent: [{ id: 's', createdAt: 0, profile: GUS }],
      blocked: [profile(6)],
    }),
    locate: async () =>
      new Map<string, FriendLocation>([
        [ANA.address, { kind: 'genesis', x: 0, y: 0 }],
        [BEN.address, { kind: 'world', name: 'party.dcl.eth' }],
      ]),
    isOnline: (address: string) => address === CAT.address,
    nearby: async () => [profile(8, false)],
  };
  setCoreForTests({
    currentScene: async () => ({
      title: 'Plaza',
      creator: '',
      parcel: { x: 0, y: 0 },
      realm: MAIN,
      genesis: true,
    }),
    state: () => ({
      tag: 'InWorld',
      inner: { realm: MAIN, parcel: { x: 0, y: 0 } },
    }),
    control: (command: unknown) => controls.push(command),
    enterWorld: (destination: unknown) => entered.push(destination),
    urls: () => ({ mainRealm: MAIN }),
  } as unknown as CoreApi);
});
afterEach(() => setCoreForTests(undefined));

describe('menu social from the core session', () => {
  it('maps friends, requests, blocked and nearby players onto the panel', async () => {
    const data = await coreSocialApi.social();

    expect(
      data.friends.map(f => [f.name, f.status, f.place, f.samePlace]),
    ).toEqual([
      ['friend1', 'online', 'Plaza', true],
      ['friend2', 'online', 'Place party', undefined],
      ['friend3', 'online', undefined, undefined],
      ['friend4', 'offline', undefined, undefined],
      ['friend6', 'blocked', undefined, undefined],
    ]);
    expect(data.friends[0]).toMatchObject({
      address: ANA.address,
      claimed: true,
      avatar: 'https://img.test/1',
    });
    expect(data.requests.map(r => [r.name, r.direction])).toEqual([
      ['friend5', 'received'],
      ['friend7', 'sent'],
    ]);
    expect(data.nearby.map(p => [p.name, p.claimed, p.place])).toEqual([
      ['friend8', false, undefined],
    ]);
    expect(await coreSocialApi.socialNearby()).toEqual(data.nearby);
  });

  it('names the scene each nearby player stands in, and none for a player the peers list misses', async () => {
    const located = new Map<string, FriendLocation>([
      [ANA.address, { kind: 'genesis', x: 0, y: 0 }],
      [profile(8).address, { kind: 'genesis', x: 0, y: 0 }],
      [profile(9).address, { kind: 'genesis', x: 5, y: 5 }],
    ]);
    const asked: string[][] = [];
    Object.assign(mockSession as object, {
      locate: async (also: string[] = []) => {
        asked.push(also);
        return located;
      },
      nearby: async () => [profile(8), profile(9), profile(10), ANA],
    });

    const data = await coreSocialApi.social();

    expect(data.nearby.map(p => [p.name, p.place])).toEqual([
      ['friend8', 'Plaza'],
      ['friend9', 'Place far'],
      ['friend10', undefined],
      ['friend1', 'Plaza'],
    ]);
    expect(asked).toHaveLength(1);
    expect(await coreSocialApi.socialNearby()).toEqual(data.nearby);
  });

  it('names the world the user is in for the players around and the friends there', async () => {
    setCoreForTests({
      currentScene: async () => ({
        title: '',
        creator: '',
        parcel: { x: 0, y: 0 },
        realm: 'https://worlds.test/world/party.dcl.eth',
        genesis: false,
      }),
    } as unknown as CoreApi);

    const data = await coreSocialApi.social();

    expect(data.nearby.map(p => p.place)).toEqual(['party']);
    expect(data.friends.map(f => [f.name, f.place, f.samePlace])).toEqual([
      ['friend1', 'Place plaza', undefined],
      ['friend2', 'party', true],
      ['friend3', undefined, undefined],
      ['friend4', undefined, undefined],
      ['friend6', undefined, undefined],
    ]);
  });

  it('loads one at a time, and the calls made meanwhile share one more load', async () => {
    let loads = 0;
    const session = mockSession as { current: () => Promise<unknown> };
    const current = session.current;
    session.current = () => {
      loads += 1;
      return current();
    };

    const first = coreSocialApi.social();
    const queued = [coreSocialApi.social(), coreSocialApi.social()];
    expect(queued[0]).toBe(queued[1]);
    expect(loads).toBe(1);
    await first;
    await Promise.all(queued);
    expect(loads).toBe(2);
  });

  it('jumps to a Genesis friend in place and to a world friend through the core', async () => {
    await coreSocialApi.jumpToFriend(ANA.address);
    expect(controls).toHaveLength(1);

    await coreSocialApi.jumpToFriend(BEN.address);
    expect(entered).toEqual([
      {
        realm: 'https://worlds.test/world/party.dcl.eth',
        parcel: { x: 1, y: 1 },
      },
    ]);

    await expect(coreSocialApi.jumpToFriend(DAN.address)).rejects.toThrow();
  });

  it('answers as a guest without a session', async () => {
    mockSession = null;
    await expect(coreSocialApi.social()).rejects.toBeInstanceOf(GuestError);
    await expect(coreSocialApi.socialNearby()).rejects.toBeInstanceOf(
      GuestError,
    );
    expect(coreSocialApi.subscribeSocial(() => {})).toEqual(
      expect.any(Function),
    );
  });
});
