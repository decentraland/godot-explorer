import { CATEGORIES, loadBadges, loadScenes } from '../src/profile/badges';
import { itemPointer } from '../src/profile/equippedOf';

const signal = new AbortController().signal;
const address = `0x${'ab'.repeat(20)}`;
const response = (data: unknown) =>
  ({ ok: true, json: async () => ({ data }) } as Response);
const badge = {
  id: 'traveler',
  name: 'Traveler',
  category: 'Explorer',
  description: 'Travel',
  assets: { '2d': { normal: 'silver.png' } },
  completedAt: null,
  progress: {
    stepsDone: 643,
    nextStepsTarget: 1000,
    lastCompletedTierAt: 1764937632579,
  },
};

afterEach(() => jest.restoreAllMocks());

it('uses public progress of the viewed address and joins the next tier by target', async () => {
  const request = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      response({
        achieved: [badge, { ...badge, id: 'hidden', hidden: true }],
        notAchieved: [{ ...badge, id: 'locked' }],
      }),
    )
    .mockResolvedValueOnce(
      response([
        {
          id: 'traveler',
          tiers: [{ tierName: 'Gold', criteria: { steps: 1000 } }],
        },
      ]),
    );
  const badges = await loadBadges(address, signal);
  expect(request.mock.calls[0][0]).toContain(
    `/users/${address}/badges?includeNotAchieved=true`,
  );
  expect(badges).toHaveLength(2);
  expect(badges[0]).toMatchObject({
    earned: true,
    image: 'silver.png',
    date: 1764937632579,
    steps: 643,
    next: { tierName: 'Gold' },
  });
  expect(badges[1]).toMatchObject({ id: 'locked', earned: false });
  expect(CATEGORIES).toEqual([
    'All',
    'Explorer',
    'Collector',
    'Creator',
    'Socializer',
    'Builder',
    'Scene',
  ]);
});

it('groups by owner, deduplicates earned badges, and resolves the parcel using Discover', async () => {
  const owner = { kind: 'land' as const, key: '-3,7' };
  const request = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      response({
        badges: [{ id: 'a' }, { id: 'b', name: 'Two', imageUrl: 'two.png' }],
      }),
    )
    .mockResolvedValueOnce(
      response([{ id: 'plaza', title: 'Plaza', base_position: '-3,7' }]),
    );
  const groups = await loadScenes(
    [
      {
        id: 'a',
        name: 'One',
        category: 'Scene',
        owner,
        earned: true,
        image: 'one.png',
        steps: 1,
        tiers: [],
        date: 100,
        description: 'One',
      },
    ],
    signal,
  );
  expect(request.mock.calls[0][0]).toContain('/owners/land/-3%2C7/badges');
  expect(groups).toHaveLength(1);
  expect(groups[0].place).toMatchObject({ title: 'Plaza', x: -3, y: 7 });
  expect(groups[0].badges.map(b => [b.id, b.earned])).toEqual([
    ['a', true],
    ['b', false],
  ]);
});

it('keeps earned NAME badges when the catalog fails and never jumps to an unrelated world', async () => {
  const entry = {
    id: 'won',
    name: 'Won',
    description: '',
    category: 'Scene',
    image: 'won.png',
    earned: true,
    steps: 1,
    date: 100,
    tiers: [],
    owner: { kind: 'name' as const, key: 'Plaza.dcl.eth' },
  };
  jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(
      response([
        { id: 'bad', world: true, title: 'Bad', world_name: 'other.dcl.eth' },
      ]),
    );
  const [group] = await loadScenes([entry, entry], signal);
  expect(group.incomplete).toBe(true);
  expect(group.place).toBeUndefined();
  expect(group.badges).toEqual([entry]);
});

it('distinguishes an empty category from an unavailable service', async () => {
  expect(await loadScenes([], signal)).toEqual([]);
  jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue({ ok: false, status: 503 } as Response);
  await expect(loadBadges(address, signal)).rejects.toThrow('503');
});

it('looks up the item rather than its NFT instance without truncating base wearables', () => {
  const item = `urn:decentraland:matic:collections-v2:${address}:3`;
  expect(itemPointer(`${item}:31593687500567156009375408305101`)).toBe(item);
  expect(itemPointer(item)).toBe(item);
  const base = 'urn:decentraland:off-chain:base-avatars:eyes_00';
  expect(itemPointer(base)).toBe(base);
});
