import type { AvatarState, Control } from '../core/native';
import type { Wearable } from './catalog';
import type { Emote } from './emotes';
import { liveApi } from './liveApi';
import type { RecommendedItem, RecommendedKind } from './recommended';

export type Catalog = { wearables: Wearable[]; emotes: Emote[] };

/** Everything the Backpack needs from the outside; `mockApi` and `liveApi` implement it. */
export interface BackpackApi {
  loadCatalog(): Promise<Catalog>;
  /** What the account owns on top of the catalog; reloaded each time the Backpack opens. */
  loadOwned(): Promise<Catalog>;
  /** Publishes the avatar the Backpack leaves on the player; false when nothing changed. */
  saveAvatar(): Promise<boolean>;
  send(command: Control): void;
  /** Latest equipped avatar, or null until the core reports it. */
  useAvatar(): AvatarState | null;
  openMarketplace(): void;
  /** The user's credits balance, for the iOS in-app purchase badge. */
  loadCredits(): Promise<number>;
  /** Items on sale for credits for the iOS row: `category` is the slot's wearable category, null
   * for All; `gender` filters by the player's body shape. */
  loadRecommended(
    kind: RecommendedKind,
    category: string | null,
    gender: string | null,
  ): Promise<RecommendedItem[]>;
  /** False for a guest that has not linked an email: it can't buy, so it gets no suggestions. */
  canShop(): boolean;
  /** Opens the marketplace's listing of `kind`, or one item's page, in the in-app browser. */
  openShop(
    target: { kind: RecommendedKind } | { item: RecommendedItem },
    gender: string | null,
  ): void;
}

let active: BackpackApi = liveApi;

export const setBackpackApi = (api: BackpackApi): void => {
  active = api;
};

export const getBackpackApi = (): BackpackApi => active;
