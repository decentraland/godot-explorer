import { rarityColors, type Rarity } from '@dcl/ui-native';

/** An item on sale for credits, suggested under the player's own (Figma `Premium-Assets`). */
export type RecommendedItem = {
  urn: string;
  name: string;
  thumbnail?: string;
  rarity: Rarity;
  /** Price in credits, the unit of the balance it is compared with. */
  price: number;
  contract: string;
  itemId: string;
};

export type RecommendedKind = 'wearables' | 'emotes';

/** Cards in the row. */
export const RECOMMENDED_COUNT = 3;
/** Entries asked for: some don't fit the player's body shape or carry no urn. */
const FETCH_COUNT = RECOMMENDED_COUNT * 3;
/** The largest credits pack: dearer items can't be bought with one purchase (1.x #2298). */
const MAX_PRICE_CREDITS = 260;
/** Polygon chains mint collections-v2 items, whose urn is `<contract>:<itemId>`. */
const CHAINS: Record<number, string> = { 137: 'matic', 80002: 'amoy' };
/** Backpack categories the marketplace names differently. */
const MARKETPLACE_CATEGORY: Record<string, string> = { hands_wear: 'hands' };
/** Categories with nothing to sell. */
const NO_SUGGESTIONS = new Set(['body_shape']);

/** Whether a slot (its wearable category, or null for All) gets suggestions. */
export const hasSuggestions = (category: string | null): boolean =>
  category === null || !NO_SUGGESTIONS.has(category);

/** The marketplace's `gender` for a body shape urn, or null when it is neither. */
export function genderOf(bodyShape: string): string | null {
  const shape = bodyShape.toLowerCase();
  if (shape.includes('female')) {
    return 'female';
  }
  return shape.includes('male') ? 'male' : null;
}

export function catalogUrl(
  base: string,
  kind: RecommendedKind,
  category: string | null,
  skip: number,
  first: number,
): string {
  const params = [
    `first=${first}`,
    `skip=${skip}`,
    `category=${kind === 'emotes' ? 'emote' : 'wearable'}`,
    'isOnSale=true',
    // Primary listings only: a resale is one token at its seller's price.
    'listingType=primary',
    'minPriceCredits=1',
    `maxPriceCredits=${MAX_PRICE_CREDITS}`,
    'sortBy=recently_listed',
  ];
  if (kind === 'wearables' && category) {
    params.push(
      `wearableCategory=${MARKETPLACE_CATEGORY[category] ?? category}`,
    );
  }
  return `${base}?${params.join('&')}`;
}

type Entry = Record<string, unknown>;

const text = (entry: Entry, key: string): string =>
  entry[key] == null ? '' : String(entry[key]);
const int = (entry: Entry, key: string): number =>
  Math.trunc(Number(entry[key] ?? 0)) || 0;

/** The catalog entry as a card, or null when it has no urn or doesn't fit the body shape. */
export function toRecommended(
  entry: Entry,
  gender: string | null,
): RecommendedItem | null {
  const itemGender = text(entry, 'gender');
  if (gender && itemGender && itemGender !== 'unisex' && itemGender !== gender) {
    return null;
  }
  const chain = CHAINS[int(entry, 'chainId')];
  const contract = text(entry, 'contractAddress');
  const itemId = text(entry, 'itemId');
  if (!chain || !contract || !itemId) {
    return null;
  }
  const rarity = text(entry, 'rarity');
  return {
    urn: `urn:decentraland:${chain}:collections-v2:${contract}:${itemId}`,
    name: text(entry, 'name'),
    thumbnail: text(entry, 'thumbnail') || undefined,
    rarity: rarity in rarityColors ? (rarity as Rarity) : 'base',
    price: int(entry, 'priceCredits'),
    contract,
    itemId,
  };
}

/** Three items on sale for credits, from a random page of the catalog, so the row varies. */
export async function fetchRecommended(
  base: string,
  kind: RecommendedKind,
  category: string | null,
  gender: string | null,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  random: () => number = Math.random,
): Promise<RecommendedItem[]> {
  const get = async (url: string) => {
    const response = await fetchImpl(url);
    if (!response.ok) {
      throw new Error(`${url} responded ${response.status}`);
    }
    return (await response.json()) as { total?: number; data?: Entry[] };
  };
  // `first=0` returns the count without a page.
  const total = int(await get(catalogUrl(base, kind, category, 0, 0)), 'total');
  if (total <= 0) {
    return [];
  }
  const skip = Math.floor(random() * (Math.max(total - FETCH_COUNT, 0) + 1));
  const page = await get(catalogUrl(base, kind, category, skip, FETCH_COUNT));
  const items: RecommendedItem[] = [];
  for (const entry of page.data ?? []) {
    const item = toRecommended(entry, gender);
    if (item) {
      items.push(item);
    }
    if (items.length === RECOMMENDED_COUNT) {
      break;
    }
  }
  return items;
}

/** What the row's button says: GET CREDITS when the balance can't pay (for the selected item, or
 * at all), else GO TO SHOP (1.x `marketplace_cta_button.gd`). */
export function ctaLabel(
  balance: number,
  selectedPrice: number | null,
): 'get_credits' | 'go_to_shop' {
  if (balance <= 0) {
    return 'get_credits';
  }
  return selectedPrice !== null && balance < selectedPrice
    ? 'get_credits'
    : 'go_to_shop';
}

/** A selected card's bar: DETAIL when the balance covers its price, else GET CREDITS. */
export const cardAction = (
  balance: number,
  price: number,
): 'detail' | 'get_credits' => (balance >= price ? 'detail' : 'get_credits');

/** Marketplace pages open in the mobile in-app-purchase view, filtered to the player's body. */
export function withMobileIap(url: string, gender: string | null): string {
  const join = url.includes('?') ? '&' : '?';
  return `${url}${join}view=mobile-iap${gender ? `&genders=${gender}` : ''}`;
}
