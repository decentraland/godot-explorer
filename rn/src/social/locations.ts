/** Where friends are right now: Genesis City from archipelago's peer list, worlds per address. */
import { timed } from './http';

export type FriendLocation =
  | { kind: 'genesis'; x: number; y: number }
  | { kind: 'world'; name: string };

/** At most this many connected-world requests in flight, as in 1.x. */
const WORLD_CONCURRENCY = 8;

const coord = (value: unknown): number | null => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && isFinite(n) ? Math.trunc(n) : null;
};

export function createLocations(
  urls: () => { archipelagoStats: string; worldsContentServer: string },
  fetchImpl: typeof fetch = timed(),
) {
  async function peers(): Promise<Map<string, FriendLocation>> {
    const response = await fetchImpl(`${urls().archipelagoStats}/comms/peers`);
    if (!response.ok) {
      throw new Error(`/comms/peers answered ${response.status}`);
    }
    const body = (await response.json()) as {
      peers?: { address?: unknown; parcel?: unknown }[];
    };
    const found = new Map<string, FriendLocation>();
    for (const peer of body.peers ?? []) {
      const parcel = Array.isArray(peer.parcel) ? peer.parcel : [];
      const [x, y] = [coord(parcel[0]), coord(parcel[1])];
      if (typeof peer.address === 'string' && x !== null && y !== null) {
        found.set(peer.address.toLowerCase(), { kind: 'genesis', x, y });
      }
    }
    return found;
  }

  async function connectedWorld(address: string): Promise<string | null> {
    // `.../world/` is the content server; the wallet routes sit on its root.
    const root = urls().worldsContentServer.replace(/\/world\/?$/, '');
    const response = await fetchImpl(
      `${root}/wallet/${address}/connected-world`,
    );
    if (!response.ok) {
      return null;
    }
    const body = (await response.json()) as { world?: unknown };
    return typeof body.world === 'string' && body.world ? body.world : null;
  }

  /**
   * Every address of `everyone` found in Genesis City, plus the world of each of `maybeInWorld`
   * that is not there. A failing service leaves its part out instead of failing the rest.
   */
  async function locate(
    everyone: string[],
    maybeInWorld: string[],
  ): Promise<Map<string, FriendLocation>> {
    const genesis = await peers().catch(
      () => new Map<string, FriendLocation>(),
    );
    const located = new Map<string, FriendLocation>();
    for (const address of everyone) {
      const at = genesis.get(address.toLowerCase());
      if (at) {
        located.set(address.toLowerCase(), at);
      }
    }
    const queue = maybeInWorld
      .map(a => a.toLowerCase())
      .filter(a => !located.has(a));
    const worker = async () => {
      for (let address = queue.shift(); address; address = queue.shift()) {
        const name = await connectedWorld(address).catch(() => null);
        if (name) {
          located.set(address, { kind: 'world', name });
        }
      }
    };
    await Promise.all(Array.from({ length: WORLD_CONCURRENCY }, worker));
    return located;
  }

  return { locate };
}

export type Locations = ReturnType<typeof createLocations>;
