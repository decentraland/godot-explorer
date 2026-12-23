import { ReactElement, useState } from 'react';
import {
  Dimensions,
  FlatList,
  Image,
  ScrollView,
  StyleSheet,
} from 'react-native';
import {
  act,
  create,
  ReactTestInstance,
  ReactTestRenderer,
} from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  CreditsBadge,
  EmoteName,
  IconButton,
  ItemCard,
  layout,
  LinkButton,
  PillButton,
  ScrollFade,
  space,
} from '@dcl/ui-native';
import { BackpackHeader, PILL_WIDTH } from '../src/backpack/BackpackHeader';
import type { RecommendedItem } from '../src/backpack/recommended';
import { AvatarHole } from '../src/backpack/AvatarStage';
import { setCoreForTests } from '../src/core';
import type { CoreApi } from '../src/core';
import { createMockCore } from '../src/core/mock';
import { CameraFocus, ColorTarget, Control } from '../src/core/native';
import { BackpackScreen } from '../src/backpack/BackpackScreen';
import { BackpackState } from '../src/backpack/backpackState';
import { DEFAULT_EMOTES } from '../src/backpack/emotes';
import {
  createMockApi,
  MockApi,
  MockApiOptions,
} from '../src/backpack/mockApi';
import { MOCK_CATALOG, MOCK_WEARABLES } from '../src/backpack/mockCatalog';
import { EmptyCopy, showsCredits } from '../src/backpack/platformPolicy';
import { registerModalApi } from '../src/modals/bridge';

const mockCore = {
  ...createMockCore(),
  showAvatarPreview: jest.fn(),
  hideAvatarPreview: jest.fn(),
  control: jest.fn(),
  avatarState: () => undefined,
} as CoreApi;

beforeEach(() => setCoreForTests(mockCore));

const metrics = {
  frame: { x: 0, y: 0, width: 400, height: 900 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const mounted: ReactTestRenderer[] = [];

async function mount(
  options: {
    api?: MockApiOptions;
    initial?: Partial<BackpackState>;
    copy?: EmptyCopy;
    footer?: ReactElement | null;
    subRow?: 'tiles' | 'pills';
    credits?: boolean;
    tools?: boolean;
  } = {},
): Promise<{ tree: ReactTestRenderer; api: MockApi }> {
  const api = createMockApi(options.api);
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>
        <BackpackScreen
          api={api}
          initial={options.initial}
          emptyCopy={options.copy ?? 'marketplace_link'}
          subRow={options.subRow}
          credits={options.credits ?? false}
          tools={options.tools}
          footer={options.footer === undefined ? null : options.footer}
        />
      </SafeAreaProvider>,
    );
  });
  mounted.push(tree);
  await act(async () => {});
  return { tree, api };
}

type Json = { children?: (Json | string)[] | null } | string;
type Node = { parent: Node | null; props: Record<string, unknown> };
/** Inside a kept, hidden grid: on screen it is transparent and untouchable. */
const offScreen = (node: Node | null): boolean =>
  node !== null &&
  (node.props.accessibilityElementsHidden === true || offScreen(node.parent));
const collect = (node: Json | Json[] | null): string =>
  node === null
    ? ''
    : Array.isArray(node)
    ? node.map(collect).join(' ')
    : typeof node === 'string'
    ? node
    : (node as { props?: { accessibilityElementsHidden?: boolean } }).props
        ?.accessibilityElementsHidden
    ? ''
    : (node.children ?? []).map(collect).join(' ');
const text = (tree: ReactTestRenderer) =>
  collect(tree.toJSON() as Json | Json[]);
const find = (tree: ReactTestRenderer, label: string) =>
  tree.root.findAll(
    node =>
      node.props.accessibilityLabel === label &&
      typeof node.props.onPress === 'function' &&
      !offScreen(node as unknown as Node),
  )[0];
const press = (tree: ReactTestRenderer, label: string) => {
  const node = find(tree, label);
  if (!node) {
    throw new Error(`no pressable labelled ${label}`);
  }
  act(() => node.props.onPress());
};
const collectChildren = (n: {
  findAll: (
    f: (x: { children: unknown[]; type: unknown }) => boolean,
  ) => { children: unknown[] }[];
}): string =>
  n
    .findAll(x => typeof x.type === 'string')
    .flatMap(x => x.children)
    .filter(c => typeof c === 'string')
    .join(' ');
const pressText = (tree: ReactTestRenderer, label: string) => {
  const node = tree.root.findAll(
    n =>
      typeof n.props.onPress === 'function' &&
      (String(n.props.accessibilityLabel ?? '').includes(label) ||
        collectChildren(n).includes(label)),
  )[0];
  act(() => node.props.onPress());
};

/** Waits for the grids the Backpack mounts hidden after its first frame (at low priority). */
const settleKept = async (tree: ReactTestRenderer) => {
  const kept = () =>
    tree.root.findAll(
      node =>
        typeof node.type === 'string' &&
        node.props.accessibilityElementsHidden === true,
    ).length;
  let last = -1;
  for (let i = 0; i < 40 && (kept() === 0 || kept() !== last); i++) {
    last = kept();
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 25));
    });
  }
};

/** Long enough for what a tap mounts hidden a frame later (the open tab's other slots). */
const nextFrames = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 150));
  });

/** The rows on screen were mounted before; a hidden grid keeps 9 cards ready, the rest can follow. */
const expectKeptRows = (
  tree: ReactTestRenderer,
  before: Set<ReactTestInstance>,
) => {
  const rows = tree.root
    .findAllByType(ItemCard)
    .filter(card => !offScreen(card as unknown as Node))
    .slice(0, 9);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.filter(card => !before.has(card)).length).toBe(0);
};

const original = Dimensions.get('window');

afterEach(() => {
  act(() => mounted.splice(0).forEach(tree => tree.unmount()));
  Dimensions.set({ window: original, screen: original });
});

describe('Backpack wearables', () => {
  it('lists the equipped items first with UNEQUIP strips under All', async () => {
    const { tree } = await mount();
    const out = text(tree);
    expect(out).toContain('Wearables');
    expect(out).toContain('Unequip');
    expect(out).toContain('EXTRAS');
  });

  it('keeps every tab grid mounted, so changing tab mounts no new cards', async () => {
    const { tree } = await mount();
    // The other tabs mount hidden after the first frame.
    await settleKept(tree);
    const before = new Set(tree.root.findAllByType(ItemCard));
    const hidden = tree.root.findAll(
      node => typeof node.type === 'string' && node.props.style?.opacity === 0,
    );
    expect(hidden.length).toBeGreaterThanOrEqual(4);
    for (const tab of ['CLOTHING', 'ALL']) {
      press(tree, tab);
      await nextFrames();
      expectKeptRows(tree, before);
    }
  });

  it('keeps every slot grid of the open tab mounted, so picking a slot mounts no new cards', async () => {
    const { tree } = await mount({ initial: { tab: 'face' } });
    await settleKept(tree);
    const before = new Set(tree.root.findAllByType(ItemCard));
    for (const slot of ['Eye', 'Hair']) {
      press(tree, slot);
      await nextFrames();
      expectKeptRows(tree, before);
    }
  });

  it('draws the grid once the avatar is known, with the worn items first', async () => {
    // Opening from Discover: the catalog is there but no preview has reported the avatar yet.
    const api = createMockApi();
    const real = api.useAvatar;
    let release: (on: boolean) => void = () => {};
    function useHeldAvatar() {
      const avatar = real();
      const [known, setKnown] = useState(false);
      release = setKnown;
      return known ? avatar : null;
    }
    api.useAvatar = useHeldAvatar;
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <SafeAreaProvider initialMetrics={metrics}>
          <BackpackScreen
            api={api}
            emptyCopy="marketplace_link"
            credits={false}
            footer={null}
          />
        </SafeAreaProvider>,
      );
    });
    mounted.push(tree);
    await act(async () => {});
    const cards = () =>
      tree.root
        .findAllByType(ItemCard)
        .filter(card => !offScreen(card as unknown as Node));
    expect(cards()).toHaveLength(0);
    await act(async () => release(true));
    const first = cards()[0];
    expect(first.props.state).toBe('unequip');
  });

  it('keeps the All order while equipping and unequipping', async () => {
    const { tree, api } = await mount();
    const names = new Set(MOCK_WEARABLES.map(w => w.name));
    const order = () =>
      tree.root
        .findAll(
          n =>
            names.has(n.props.accessibilityLabel) &&
            typeof n.props.onPress === 'function' &&
            !offScreen(n as unknown as Node),
        )
        .map(n => n.props.accessibilityLabel as string)
        .filter((name, i, all) => all.indexOf(name) === i);
    const before = order();
    const item = MOCK_WEARABLES.find(
      w => w.name === before[before.length - 1],
    )!;
    press(tree, item.name);
    await act(async () => {});
    expect(api.calls).toContainEqual(new Control.Equip({ urn: item.id }));
    expect(order()).toEqual(before);
    press(tree, item.name);
    await act(async () => {});
    expect(order()).toEqual(before);
  });

  it('equips on tap and keeps the body shape untouched when it is already worn', async () => {
    const { tree, api } = await mount({ initial: { tab: 'extras' } });
    const hat = MOCK_WEARABLES.find(w => w.category === 'hat')!;
    press(tree, hat.name);
    expect(api.calls).toContainEqual(new Control.Equip({ urn: hat.id }));
    press(tree, hat.name);
    expect(api.calls).toContainEqual(new Control.Unequip({ urn: hat.id }));
    const { tree: body, api: bodyApi } = await mount({
      initial: { tab: 'body' },
    });
    press(body, 'BaseMale');
    expect(
      bodyApi.calls.some(c => c.tag === 'SetBodyShape' || c.tag === 'Unequip'),
    ).toBe(false);
  });

  it('shows the swatch row inline and opens the editor from the wheel', async () => {
    const { tree, api } = await mount({
      initial: { tab: 'face', slotByTab: { face: 'hair' } },
    });
    press(tree, '#5a3410');
    expect(api.calls).toContainEqual(
      new Control.SetColor({ target: ColorTarget.Hair, color: '#5a3410' }),
    );
    press(tree, 'Custom color');
    expect(text(tree)).toContain('Hair color');
    expect(text(tree)).toContain('Saturation');
    press(tree, 'Back');
    expect(text(tree)).not.toContain('Hair color');
  });

  it.each([
    ['body', 'skin'],
    ['face', 'facial_hair'],
    ['face', 'eyebrows'],
    ['face', 'mouth'],
  ] as const)('has no swatches under %s: %s', async (tab, slot) => {
    const { tree } = await mount({
      initial: { tab, slotByTab: { [tab]: slot } },
    });
    expect(find(tree, 'Custom color')).toBeUndefined();
  });

  it('scrolls only the cards: tabs, slots and swatches stay put', async () => {
    const { tree } = await mount({
      initial: { tab: 'face', slotByTab: { face: 'hair' } },
    });
    const scrolls = (node: ReactTestInstance | null): boolean =>
      node !== null && (node.type === FlatList || scrolls(node.parent));
    const card = tree.root.findAllByType(ItemCard).find(scrolls);
    expect(card).toBeDefined();
    expect(scrolls(find(tree, 'FACE'))).toBe(false);
    expect(scrolls(find(tree, 'Eyebrows'))).toBe(false);
    expect(scrolls(find(tree, 'Custom color'))).toBe(false);
  });

  it('draws the pill row in the pill generation', async () => {
    const { tree } = await mount({
      subRow: 'pills',
      initial: { tab: 'body', slotByTab: { body: 'shape' } },
    });
    expect(find(tree, 'Custom color')).toBeDefined();
    expect(
      tree.root.findAll(n => n.props.label === 'Skin').length,
    ).toBeGreaterThan(0);
  });

  it.each(['pills', 'tiles'] as const)(
    'keeps the skin swatches when the filter hides every body (%s)',
    async subRow => {
      const { tree } = await mount({
        subRow,
        initial: {
          tab: 'body',
          slotByTab: { body: 'shape' },
          filter: 'collectibles',
        },
      });
      expect(text(tree)).toContain('Nothing here yet');
      expect(find(tree, 'Custom color')).toBeDefined();
    },
  );

  it('sends the head zoom when the face tab opens', async () => {
    const { tree, api } = await mount();
    pressText(tree, 'FACE');
    expect(api.calls).toContainEqual(
      new Control.FocusCamera({ focus: CameraFocus.Head }),
    );
  });

  it.each([
    ['marketplace_link', 'Marketplace'],
    ['shop', 'Find new ones in the Shop'],
    ['none', 'Nothing here yet'],
  ] as const)('draws the %s empty copy', async (copy, expected) => {
    const { tree, api } = await mount({
      initial: { tab: 'body', slotByTab: { body: 'skin' } },
      copy,
    });
    const out = text(tree);
    expect(out).toContain('Nothing here yet');
    expect(out).toContain(expected);
    expect(out.includes('Shop')).toBe(copy === 'shop');
    if (copy === 'marketplace_link') {
      act(() => tree.root.findByType(LinkButton).props.onPress());
      expect(api.marketplaceOpens).toBe(1);
    }
  });

  it('shows the loading skeleton and the connection lost state', async () => {
    const loading = await mount({
      api: { catalog: 'loading' },
      initial: { tab: 'clothing' },
    });
    expect(text(loading.tree)).not.toContain('Nothing here yet');
    const lost = await mount({ api: { catalog: 'error' } });
    expect(text(lost.tree)).toContain('Connection lost');
    await act(async () => press(lost.tree, 'Try again'));
  });

  it('applies the Collectibles filter and shows the red dot', async () => {
    const { tree } = await mount({ initial: { tab: 'clothing' } });
    press(tree, 'Filter');
    pressText(tree, 'Collectibles');
    expect(find(tree, 'green_hoodie')).toBeUndefined();
    expect(find(tree, 'xmas_sweater')).toBeDefined();
    expect(text(tree)).not.toContain('Collectibles');
    press(tree, 'Filter');
    expect(text(tree)).toContain('Collectibles');
  });

  it('keeps the last row padded when the grid is partial', async () => {
    const { tree } = await mount({
      initial: { tab: 'extras', slotByTab: { extras: 'tiara' } },
    });
    expect(find(tree, 'tiara_5')).toBeDefined();
  });
});

describe('Backpack emotes', () => {
  it('selects a slot, arms EQUIP on the first tap and equips on the second', async () => {
    const { tree, api } = await mount({ initial: { mode: 'emotes' } });
    press(tree, 'Emote slot 2');
    expect(text(tree)).toContain(MOCK_CATALOG.emotes[1].name);
    const target = DEFAULT_EMOTES[2];
    press(tree, MOCK_CATALOG.emotes[2].name);
    expect(api.calls).toContainEqual(
      new Control.PlayPreviewEmote({ urn: target.urn }),
    );
    expect(text(tree)).toContain('Equip');
    press(tree, MOCK_CATALOG.emotes[2].name);
    expect(api.calls).toContainEqual(
      new Control.SetEmoteSlot({ slot: 1, urn: target.urn }),
    );
    expect(text(tree)).toContain('Equipped');
  });

  it('unequips from an UNEQUIP tile and shows the empty collectibles state', async () => {
    const { tree, api } = await mount({
      initial: { mode: 'emotes', emoteSlot: 0 },
    });
    press(tree, MOCK_CATALOG.emotes[0].name);
    expect(api.calls).toContainEqual(
      new Control.SetEmoteSlot({ slot: 0, urn: '' }),
    );
    const none = await mount({
      initial: { mode: 'emotes', filter: 'collectibles' },
      api: { catalog: { ...MOCK_CATALOG, emotes: DEFAULT_EMOTES } },
    });
    expect(text(none.tree)).toContain('Nothing here yet');
  });
});

describe('Backpack QA feedback on build 2954', () => {
  it.each([
    ['body', 'shape'],
    ['face', 'hair'],
    ['face', 'eyes'],
  ] as const)(
    'shows the colour presets in the onboarding editor too: %s %s',
    async (tab, slot) => {
      const { tree } = await mount({
        tools: false,
        initial: { tab, slotByTab: { [tab]: slot } },
      });
      expect(find(tree, 'Custom color')).toBeDefined();
    },
  );

  it('never lets the kept grids be flattened, which broke iOS tab switches', async () => {
    const { tree } = await mount({ tools: false, initial: { tab: 'face' } });
    const layers = tree.root.findAll(
      node =>
        typeof node.type === 'string' &&
        node.props.accessibilityElementsHidden !== undefined &&
        node.props.pointerEvents !== undefined,
    );
    expect(layers.length).toBeGreaterThan(1);
    layers.forEach(layer => expect(layer.props.collapsable).toBe(false));
  });

  it('draws no UNEQUIP bar on the worn body shape: it cannot be taken off', async () => {
    const { tree } = await mount({
      initial: { tab: 'body', slotByTab: { body: 'shape' } },
    });
    const shapes = tree.root
      .findAllByType(ItemCard)
      .filter(
        card =>
          !offScreen(card as unknown as Node) && card.props.state === 'unequip',
      );
    expect(shapes.length).toBeGreaterThan(0);
    shapes.forEach(card => expect(card.props.actionLabel).toBeUndefined());
  });
});

describe('Backpack emote preview', () => {
  it('plays the emote of a slot when it is selected', async () => {
    const { tree, api } = await mount({ initial: { mode: 'emotes' } });
    press(tree, 'Emote slot 2');
    expect(api.calls).toContainEqual(
      new Control.PlayPreviewEmote({ urn: DEFAULT_EMOTES[1].urn }),
    );
  });

  it('stops the emote when the player goes back to Wearables', async () => {
    const { tree, api } = await mount({ initial: { mode: 'emotes' } });
    press(tree, MOCK_CATALOG.emotes[2].name);
    expect(api.calls).not.toContainEqual(new Control.StopPreviewEmote());
    press(tree, 'Wearables');
    expect(api.calls[api.calls.length - 1]).toEqual(
      new Control.StopPreviewEmote(),
    );
  });

  it('names the emote with the DS EmoteName, base emotes in the Common colour', async () => {
    const { tree } = await mount({ initial: { mode: 'emotes' } });
    press(tree, 'Emote slot 2');
    const name = tree.root.findByType(EmoteName);
    expect(name.props.name).toBe(MOCK_CATALOG.emotes[1].name);
    expect(name.props.rarity).toBe('common');
  });
});

const ON_SALE: RecommendedItem[] = [1, 2, 3].map(n => ({
  urn: `urn:decentraland:matic:collections-v2:0xabc:${n}`,
  name: `Premium ${n}`,
  rarity: 'epic',
  price: n * 20,
  contract: '0xabc',
  itemId: String(n),
}));

describe('Backpack recommended for you (iOS)', () => {
  const shop = (
    api: MockApiOptions = {},
    initial: Partial<BackpackState> = {},
  ) =>
    mount({
      credits: true,
      api: { recommended: ON_SALE, credits: 30, ...api },
      initial: {
        tab: 'clothing',
        slotByTab: { clothing: 'upper_body' },
        ...initial,
      },
    });

  it("lists three items on sale after the player's own, then GO TO SHOP", async () => {
    const { tree } = await shop();
    await nextFrames();
    expect(text(tree)).toContain('Recommended for you');
    expect(text(tree)).toContain('Go to Shop');
    expect(find(tree, 'Premium 1')).toBeDefined();
    const cards = tree.root
      .findAllByType(ItemCard)
      .filter(card => !offScreen(card as unknown as Node));
    const firstPremium = cards.findIndex(
      card => card.props.label === 'Premium 1',
    );
    expect(firstPremium).toBeGreaterThan(0);
    expect(cards[firstPremium].props.price).toBe('20');
  });

  it('tries an item on without saving it, and takes it off on a second tap', async () => {
    const { tree, api } = await shop();
    await nextFrames();
    press(tree, 'Premium 1');
    expect(api.calls).toContainEqual(
      new Control.PreviewWearable({ urn: ON_SALE[0].urn }),
    );
    expect(api.calls.some(call => call instanceof Control.Equip)).toBe(false);
    press(tree, 'Premium 1');
    expect(api.calls[api.calls.length - 1]).toEqual(
      new Control.PreviewWearable({ urn: '' }),
    );
  });

  it('takes the item off when the player changes section', async () => {
    const { tree, api } = await shop();
    await nextFrames();
    press(tree, 'Premium 1');
    press(tree, 'BODY');
    // The section's camera focus is asked for right after, so the try-on is the last preview call.
    expect(
      api.calls.filter(call => call instanceof Control.PreviewWearable).pop(),
    ).toEqual(new Control.PreviewWearable({ urn: '' }));
  });

  it('offers DETAIL when the balance pays, else GET CREDITS', async () => {
    const show = jest.fn();
    registerModalApi({
      show,
      dismiss: jest.fn(),
      askPassword: jest.fn(),
      isOpen: () => false,
    });
    const { tree, api } = await shop();
    await nextFrames();
    press(tree, 'Premium 1');
    press(tree, 'Detail');
    expect(api.shopOpens).toEqual([ON_SALE[0].urn]);
    press(tree, 'Premium 2');
    // 40 credits on a balance of 30.
    expect(text(tree)).toContain('Get Credits');
    press(tree, 'Get Credits');
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'backpack-credits-unavailable' }),
    );
    registerModalApi(null);
  });

  it('says GET CREDITS with no credits, and GO TO SHOP opens the Shop', async () => {
    const poor = await shop({ credits: 0 });
    await nextFrames();
    expect(text(poor.tree)).toContain('Get Credits');
    expect(text(poor.tree)).not.toContain('Go to Shop');
    const { tree, api } = await shop();
    await nextFrames();
    press(tree, 'Go to Shop');
    expect(api.shopOpens).toEqual(['wearables']);
  });

  it('shows only the suggestions in an empty slot', async () => {
    const { tree } = await shop(
      {},
      { slotByTab: { clothing: 'feet' }, filter: 'collectibles' },
    );
    await nextFrames();
    expect(text(tree)).toContain('Recommended for you');
    expect(text(tree)).not.toContain('Nothing here yet');
  });

  it('suggests emotes in Emotes', async () => {
    const { tree, api } = await shop({}, { mode: 'emotes' });
    await nextFrames();
    expect(text(tree)).toContain('Recommended for you');
    press(tree, 'Premium 1');
    expect(api.calls).toContainEqual(
      new Control.PlayPreviewEmote({ urn: ON_SALE[0].urn }),
    );
    press(tree, 'Go to Shop');
    expect(api.shopOpens).toEqual(['emotes']);
  });

  it('suggests nothing to guests, off iOS, or for the body shape', async () => {
    const guest = await shop({ guest: true });
    await nextFrames();
    expect(text(guest.tree)).not.toContain('Recommended for you');
    const android = await mount({
      api: { recommended: ON_SALE },
      initial: { tab: 'clothing', slotByTab: { clothing: 'upper_body' } },
    });
    await nextFrames();
    expect(text(android.tree)).not.toContain('Recommended for you');
    const shape = await shop({}, { tab: 'body', slotByTab: { body: 'shape' } });
    await nextFrames();
    expect(text(shape.tree)).not.toContain('Recommended for you');
  });
});

describe('Backpack layouts', () => {
  it('renders the landscape split without the footer', async () => {
    Dimensions.set({
      window: { width: 800, height: 360, scale: 1, fontScale: 1 },
      screen: { width: 800, height: 360, scale: 1, fontScale: 1 },
    });
    const { tree } = await mount({ footer: <></> });
    expect(text(tree)).toContain('ALL');
    const emotes = await mount({ initial: { mode: 'emotes' } });
    expect(
      emotes.tree.root.findAll(
        n => n.props.accessibilityLabel === 'Emote slot 10',
      ),
    ).not.toHaveLength(0);
    expect(text(emotes.tree)).toContain('Wheel');
  });

  it('fades the slot and swatch rows, and runs the zoomed avatar to the bottom, in landscape', async () => {
    Dimensions.set({
      window: { width: 800, height: 360, scale: 1, fontScale: 1 },
      screen: { width: 800, height: 360, scale: 1, fontScale: 1 },
    });
    const bottom = (tree: ReactTestRenderer) =>
      StyleSheet.flatten(tree.root.findByType(AvatarHole).props.style)
        .marginBottom;
    const hair = await mount({
      initial: { tab: 'face', slotByTab: { face: 'hair' } },
    });
    const fades = hair.tree.root
      .findAllByType(ScrollFade)
      .filter(fade => !offScreen(fade as unknown as Node));
    expect(fades).toHaveLength(2);
    // A scrolled row is cut at the cards' left edge, and its first item starts there too.
    fades.forEach(fade => {
      const clip = StyleSheet.flatten(fade.props.style).marginLeft as number;
      const content = StyleSheet.flatten(
        fade.findByType(ScrollView).props.contentContainerStyle,
      ).paddingLeft as number;
      expect(clip).toBeLessThan(layout.gutter);
      expect(clip + content).toBe(layout.gutter);
    });
    expect(bottom(hair.tree)).toBe(0);
    const all = await mount();
    expect(bottom(all.tree)).toBeGreaterThan(0);
  });

  it('moves the sheet under Wearables only', async () => {
    const { tree } = await mount({ initial: { sheet: 'full' } });
    expect(find(tree, 'Collapse sheet')).toBeDefined();
    pressText(tree, 'Emotes');
    expect(find(tree, 'Collapse sheet')).toBeUndefined();
    expect(find(tree, 'Expand sheet')).toBeUndefined();
    // The slots show once the sheet has come down.
    for (let i = 0; i < 80 && !find(tree, 'Emote slot 1'); i++) {
      await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 25));
      });
    }
    expect(find(tree, 'Emote slot 1')).toBeDefined();
  });

  it.each(['half', 'peek'] as const)(
    'keeps the spotlight in proportion (%s)',
    async sheet => {
      const { tree } = await mount({ initial: { sheet } });
      const shown = tree.root
        .findAllByType(Image)
        .map(image => StyleSheet.flatten(image.props.style))
        .find(style => Number(style.width) > 600)!;
      expect(Number(shown.height) / Number(shown.width)).toBeCloseTo(
        1475 / 1372,
      );
    },
  );

  it('renders the three sheet snaps', async () => {
    for (const sheet of ['peek', 'half', 'full'] as const) {
      const { tree } = await mount({ initial: { sheet } });
      expect(tree.toJSON()).not.toBeNull();
    }
  });

  it('shows the credits balance at the end of the header on iOS, in both modes', async () => {
    expect(showsCredits('ios')).toBe(true);
    expect(showsCredits('android')).toBe(false);
    const { tree } = await mount({ api: { credits: 120 }, credits: true });
    expect(tree.root.findByType(CreditsBadge).props.amount).toBe(120);
    const off = await mount({ api: { credits: 120 } });
    expect(off.tree.root.findAllByType(CreditsBadge)).toHaveLength(0);
    const full = await mount({ credits: true, initial: { sheet: 'full' } });
    expect(full.tree.root.findAllByType(CreditsBadge)).toHaveLength(1);
    const emotes = await mount({ credits: true, initial: { mode: 'emotes' } });
    expect(emotes.tree.root.findAllByType(CreditsBadge)).toHaveLength(1);
  });

  it('leads the portrait header with the filter, and the pills carry no icon', async () => {
    const { tree } = await mount({ credits: true });
    const header = tree.root.findByType(BackpackHeader);
    const order = header
      .findAll(
        node =>
          node.type === IconButton ||
          node.type === PillButton ||
          node.type === CreditsBadge,
      )
      .map(node => (node.type === PillButton ? node.props.label : node.type));
    expect(order).toEqual([IconButton, 'Wearables', 'Emotes', CreditsBadge]);
    header
      .findAllByType(PillButton)
      .forEach(pill => expect(pill.props.icon).toBeUndefined());
  });

  it('gives both pills the Figma width and centres them unless the badge needs more room', async () => {
    const { tree } = await mount({ credits: true });
    const header = tree.root.findByType(BackpackHeader);
    header
      .findAllByType(PillButton)
      .forEach(pill => expect(pill.props.width).toBe(PILL_WIDTH));
    const row = header.findAll(
      node => typeof node.type === 'string' && !!node.props.onLayout,
    )[0];
    const measure = (node: ReactTestInstance, width: number) =>
      act(() => node.props.onLayout({ nativeEvent: { layout: { width } } }));
    const sides = () => {
      const [start, , end] = row.children as ReactTestInstance[];
      return [start, end].map(side => {
        const style = StyleSheet.flatten(side.props.style);
        // A zero flex basis collapses the spacer and puts Wearables under Back on web.
        expect(style.flex).toBeUndefined();
        return style.width;
      });
    };
    const [startSide, , endSide] = row.children as ReactTestInstance[];
    expect(startSide.findAllByType(IconButton)).toHaveLength(1);
    expect(endSide.findAllByType(CreditsBadge)).toHaveLength(1);
    const content = endSide.findAll(
      node => typeof node.type === 'string' && !!node.props.onLayout,
    )[0];
    const pills = 2 * PILL_WIDTH + space.lg;
    // A badge that fits its half leaves the sides equal: the pills on the centre line.
    measure(row, pills + 300);
    measure(content, 120);
    expect(sides()).toEqual([150, 150]);
    // A wider one keeps its width and pushes the pills over.
    measure(content, 200);
    expect(sides()).toEqual([100, 200]);
  });
});

describe('Backpack data', () => {
  it('adds what the account owns after the catalog', async () => {
    const sweater = MOCK_WEARABLES.find(w => w.name === 'xmas_sweater')!;
    const { tree } = await mount({
      initial: { tab: 'clothing', filter: 'collectibles' },
      api: {
        catalog: {
          ...MOCK_CATALOG,
          wearables: MOCK_WEARABLES.filter(w => w !== sweater),
        },
        owned: { wearables: [sweater], emotes: [] },
      },
    });
    expect(find(tree, 'xmas_sweater')).toBeDefined();
  });

  it('saves the avatar once when the Backpack goes away', async () => {
    const { tree, api } = await mount();
    expect(api.saves).toBe(0);
    act(() => tree.unmount());
    expect(api.saves).toBe(1);
  });

  it('asks to try again when the save fails', async () => {
    const show = jest.fn();
    registerModalApi({
      show,
      dismiss: jest.fn(),
      askPassword: jest.fn(),
      isOpen: () => false,
    });
    const { tree, api } = await mount({ api: { saveFails: true } });
    await act(async () => tree.unmount());
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'backpack-save-failed' }),
    );
    await act(async () => show.mock.calls[0][0].buttons[1].onPress());
    expect(api.saves).toBe(2);
    registerModalApi(null);
  });
});
