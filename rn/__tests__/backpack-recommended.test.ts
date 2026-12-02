import {
  cardAction,
  catalogUrl,
  ctaLabel,
  fetchRecommended,
  genderOf,
  hasSuggestions,
  toRecommended,
  withMobileIap,
} from '../src/backpack/recommended';

const BASE = 'https://marketplace-api.decentraland.org/v3/catalog/unified';

const entry = (over: Record<string, unknown> = {}) => ({
  name: 'Cape',
  thumbnail: 'https://thumb',
  rarity: 'epic',
  priceCredits: '40',
  chainId: 137,
  contractAddress: '0xabc',
  itemId: '3',
  gender: 'unisex',
  ...over,
});

const respond = (bodies: unknown[]) => {
  const urls: string[] = [];
  const fetchImpl = ((url: string) => {
    urls.push(url);
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve(bodies.shift()),
    });
  }) as unknown as typeof fetch;
  return { urls, fetchImpl };
};

describe('Recommended for you (1.x marketplace_recommended_section)', () => {
  it('asks for primary listings priced in credits, up to the biggest pack', () => {
    const url = catalogUrl(BASE, 'wearables', 'hands_wear', 6, 9);
    expect(url).toBe(
      `${BASE}?first=9&skip=6&category=wearable&isOnSale=true&listingType=primary` +
        '&minPriceCredits=1&maxPriceCredits=260&sortBy=recently_listed&wearableCategory=hands_wear',
    );
    expect(catalogUrl(BASE, 'emotes', null, 0, 0)).toContain('category=emote');
    expect(catalogUrl(BASE, 'emotes', null, 0, 0)).not.toContain(
      'wearableCategory',
    );
    expect(catalogUrl(BASE, 'wearables', null, 0, 0)).not.toContain(
      'wearableCategory',
    );
  });

  it('has nothing to suggest for the body shape', () => {
    expect(hasSuggestions('body_shape')).toBe(false);
    expect(hasSuggestions('skin')).toBe(true);
    expect(hasSuggestions(null)).toBe(true);
  });

  it('builds the urn, keeps the price in credits and skips what does not fit', () => {
    expect(toRecommended(entry(), 'male')).toEqual({
      urn: 'urn:decentraland:matic:collections-v2:0xabc:3',
      name: 'Cape',
      thumbnail: 'https://thumb',
      rarity: 'epic',
      price: 40,
      contract: '0xabc',
      itemId: '3',
    });
    expect(toRecommended(entry({ gender: 'female' }), 'male')).toBeNull();
    expect(toRecommended(entry({ chainId: 1 }), 'male')).toBeNull();
    expect(toRecommended(entry({ itemId: null }), 'male')).toBeNull();
    expect(toRecommended(entry({ rarity: 'odd' }), null)?.rarity).toBe('base');
  });

  it('reads the body shape as the marketplace gender, female first', () => {
    expect(genderOf('urn:decentraland:off-chain:base-avatars:BaseFemale')).toBe(
      'female',
    );
    expect(genderOf('urn:decentraland:off-chain:base-avatars:BaseMale')).toBe(
      'male',
    );
    expect(genderOf('')).toBeNull();
  });

  it('counts first, then takes three from a random page', async () => {
    const page = [
      entry({ itemId: '1', gender: 'female' }),
      entry({ itemId: '2' }),
      entry({ itemId: '3' }),
      entry({ itemId: '4' }),
      entry({ itemId: '5' }),
    ];
    const { urls, fetchImpl } = respond([{ total: 30 }, { data: page }]);
    const items = await fetchRecommended(
      BASE,
      'wearables',
      'hat',
      'male',
      fetchImpl,
      () => 0.5,
    );
    expect(urls[0]).toContain('first=0&skip=0');
    // 30 - 9 = 21 pages of start: half of 22 is 11.
    expect(urls[1]).toContain('first=9&skip=11');
    expect(items.map(item => item.itemId)).toEqual(['2', '3', '4']);
  });

  it('suggests nothing when nothing is on sale', async () => {
    const { urls, fetchImpl } = respond([{ total: 0 }]);
    expect(
      await fetchRecommended(BASE, 'emotes', null, null, fetchImpl),
    ).toEqual([]);
    expect(urls).toHaveLength(1);
  });

  it('says GET CREDITS when the balance cannot pay, else GO TO SHOP', () => {
    expect(ctaLabel(0, null)).toBe('get_credits');
    expect(ctaLabel(10, null)).toBe('go_to_shop');
    expect(ctaLabel(10, 40)).toBe('get_credits');
    expect(ctaLabel(40, 40)).toBe('go_to_shop');
    expect(cardAction(40, 40)).toBe('detail');
    expect(cardAction(39, 40)).toBe('get_credits');
  });

  it('opens marketplace pages in the mobile in-app-purchase view for the body shape', () => {
    expect(withMobileIap('https://m/browse?section=wearables', 'female')).toBe(
      'https://m/browse?section=wearables&view=mobile-iap&genders=female',
    );
    expect(withMobileIap('https://m/item', null)).toBe(
      'https://m/item?view=mobile-iap',
    );
  });
});
