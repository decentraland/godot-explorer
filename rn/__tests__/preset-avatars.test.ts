import { fetchPresetAvatars } from '../src/flow/presetAvatars';

const profile = (name: string) => ({
  avatars: [
    {
      avatar: {
        bodyShape: name,
        wearables: [],
        snapshots: { body: `https://img.test/${name}.png` },
      },
    },
  ],
});
const reply = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body } as Response);

/** Answers each request with what the registry and the catalyst have for the id it names. */
function serve(
  registry: (id: string) => Response,
  catalyst: (id: string) => Response,
) {
  return jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url, init) =>
      init?.method === 'POST'
        ? registry(JSON.parse(String(init.body)).ids[0])
        : catalyst(String(url).split('/').pop()!),
    );
}

describe('starting looks', () => {
  afterEach(() => jest.restoreAllMocks());

  it('come from the registry, in order, with a catalyst that has none', async () => {
    serve(
      id => reply(200, [profile(id)]),
      () => reply(404, {}),
    );
    const found = await fetchPresetAvatars();
    expect(found.map(each => each.id)).toEqual(
      Array.from({ length: 12 }, (_, i) => `default${i + 1}`),
    );
    expect(found[11].thumbnail).toBe('https://img.test/default12.png');
  });

  it('come from the catalyst when the registry is down or lacks them', async () => {
    serve(
      id => (id === 'default1' ? reply(200, []) : reply(503, {})),
      id => reply(200, profile(id)),
    );
    expect(await fetchPresetAvatars()).toHaveLength(12);
  });

  it('are none when neither answers', async () => {
    serve(
      () => reply(503, {}),
      () => reply(404, {}),
    );
    expect(await fetchPresetAvatars()).toEqual([]);
  });
});
