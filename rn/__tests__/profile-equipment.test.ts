import { resolveEquipment } from '../src/profile/equippedOf';
import { DEFAULT_EMOTES } from '../src/backpack/emotes';

jest.mock('../src/backpack/catalog', () => ({
  contentsUrl: () => 'https://content/',
  entitiesUrl: () => 'https://entities/active',
  loadWearables: async () => [],
}));

afterEach(() => jest.restoreAllMocks());

const item = 'urn:decentraland:matic:collections-v2:0xabc:4';
const token = `${item}:123`;
const entity = (urn: string) => ({
  pointers: [urn],
  metadata: { name: 'Dance', thumbnail: 'art.png' },
  content: [{ file: 'art.png', hash: 'image' }],
});

it('resolves base and NFT emotes by POST and keeps their playable urns', async () => {
  const base = DEFAULT_EMOTES[0].urn;
  const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    json: async () => [entity(base), entity(item)],
  } as Response);
  const result = await resolveEquipment({
    wearables: [],
    emotes: [base, token],
  });
  expect(fetch).toHaveBeenCalledWith(
    'https://entities/active',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ pointers: [base, item] }),
    }),
  );
  expect(result.partial).toBe(false);
  expect(result.items.map(i => [i.id, i.thumbnail])).toEqual([
    [base, 'https://content/image'],
    [token, 'https://content/image'],
  ]);
});

it('keeps successful batches and distinguishes a failed batch from empty equipment', async () => {
  jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({
      ok: true,
      json: async () => [entity(item)],
    } as Response);
  const wearables = Array.from({ length: 20 }, (_, i) => `urn:${i}`);
  const result = await resolveEquipment({ wearables, emotes: [token] });
  expect(result.partial).toBe(true);
  expect(result.items.map(i => i.id)).toEqual([token]);
  expect(await resolveEquipment({ wearables: [], emotes: [] })).toEqual({
    items: [],
    partial: false,
  });
});
