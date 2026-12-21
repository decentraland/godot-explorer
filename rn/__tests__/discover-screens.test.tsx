import { ReactElement } from 'react';
import { FlatList, Text, TextInput } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DiscoverCardSkeleton } from '@dcl/ui-native';
import { NavProvider, useNav, Nav } from '../src/app/NavProvider';
import { getScreen } from '../src/app/registry';
import { ApiProvider } from '../src/discover/ApiContext';
import { PlaceCard } from '../src/discover/Cards';
import { DiscoverScreen } from '../src/discover/DiscoverScreen';
import { CategoryChips } from '../src/discover/CategoryChips';
import { FeatureBanners } from '../src/discover/FeatureBanners';
import { forgetAll } from '../src/discover/catalog';
import { setFlags } from '../src/discover/flags';
import { ID } from '../src/discover/galleryIds';
import { createMockApi, MockOptions } from '../src/discover/mockApi';
import { BANNERS, PLACES } from '../src/discover/mockData';
import { Rail } from '../src/discover/Rail';
import type { RailState } from '../src/discover/rails';
import type { Place } from '../src/discover/api';
import { t } from '../src/i18n';
import { StoryScreen } from '../src/discover/StoryScreen';
import { getPreview } from '../src/gallery/registry';
import '../src/discover/gallery';
import { setCoreForTests } from '../src/core';
import { createMockCore } from '../src/core/mock';
import { sideGutter } from '../src/discover/gutter';
import { closeAddEmail, subscribeAddEmail } from '../src/addEmail/store';

const metrics = {
  frame: { x: 0, y: 0, width: 360, height: 800 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

let nav!: Nav;
function Probe() {
  nav = useNav();
  return null;
}

// Unmounted after each test: a mounted Discover keeps listening (favorites) and would reload
// under every later test.
const mounted: ReactTestRenderer[] = [];

async function mount(node: ReactElement, options?: MockOptions) {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>
        <ApiProvider api={createMockApi(options)}>
          <NavProvider>
            <Probe />
            {node}
          </NavProvider>
        </ApiProvider>
      </SafeAreaProvider>,
    );
  });
  await act(async () => {});
  mounted.push(tree);
  return tree;
}

const text = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON());
const noop = () => {};

beforeEach(() => {
  forgetAll();
  jest.useFakeTimers();
});
afterEach(() => {
  act(() => mounted.splice(0).forEach(tree => tree.unmount()));
  jest.useRealTimers();
});

beforeEach(() => setCoreForTests(createMockCore({ signedIn: true })));
afterEach(() => setCoreForTests(undefined));

describe('every Discover preview renders', () => {
  const ids = Object.values(ID).filter(id => getPreview(id));
  it('registers the designed frames', () =>
    expect(ids.length).toBeGreaterThan(69));
  it.each(ids)('%s', async id => {
    const tree = await mount(getPreview(id)!.render());
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(tree.toJSON()).not.toBeNull();
  });
});

describe('DiscoverScreen', () => {
  it('shows the rails once loaded', async () => {
    const tree = await mount(
      <DiscoverScreen onJumpIn={noop} played={[PLACES[0]]} />,
    );
    const order = [
      'Jump back in',
      'Popular',
      'Friends online',
      'New in Decentraland',
      'Events',
      'Favorites',
      'My Places',
    ].map(title => text(tree).indexOf(`"${title}"`));
    expect(order.every((at, i) => at > (order[i - 1] ?? -1))).toBe(true);
    expect(text(tree)).toContain('Butterfly Prawn Farming');
  });

  it('shows only the banner, Events, Jump back in and Popular skeletons on the first load', async () => {
    const tree = await mount(<DiscoverScreen onJumpIn={noop} played={[]} />, {
      hang: true,
    });
    expect(text(tree)).toContain('Events');
    expect(text(tree)).toContain('Jump back in');
    expect(text(tree)).toContain('Popular');
    expect(text(tree)).not.toContain('GAME');
    expect(text(tree)).not.toContain('Friends');
  });

  it('hides Jump back in and Friends for a new player', async () => {
    const tree = await mount(<DiscoverScreen onJumpIn={noop} played={[]} />, {
      noFriends: true,
    });
    expect(text(tree)).toContain('Popular');
    expect(text(tree)).not.toContain('Jump back in');
    expect(text(tree)).not.toContain('Friends');
  });

  it('shows the Add email card to a guest only, and its button opens the flow', async () => {
    const guest = await mount(<DiscoverScreen onJumpIn={noop} played={[]} />, {
      guest: true,
    });
    expect(text(guest)).toContain('Unlock the full experience');
    const add = guest.root.findAll(
      n => n.props.accessibilityLabel === 'ADD EMAIL' && !!n.props.onPress,
    )[0];
    expect(add.props.accessibilityState.disabled).toBe(false);
    const opened: number[] = [];
    const off = subscribeAddEmail(() => opened.push(1));
    act(() => add.props.onPress());
    off();
    closeAddEmail();
    expect(opened.length).toBe(1);
    const member = await mount(<DiscoverScreen onJumpIn={noop} played={[]} />);
    expect(text(member)).not.toContain('Unlock the full experience');
  });

  it('splits the spare width of a wide phone between both sides', () => {
    expect(sideGutter(415, 900, 415 / 360)).toBeCloseTo(0, 5);
    expect(sideGutter(415, 900, 1.125)).toBeCloseTo(4.44, 1);
    expect(sideGutter(360, 800, 1)).toBeCloseTo(0, 5);
    expect(sideGutter(360, 640, 0.8)).toBeCloseTo(45, 0);
    expect(sideGutter(900, 415, 1.125)).toBeCloseTo(4.44, 1);
  });

  it('shows connection lost and a tap on it reloads', async () => {
    const tree = await mount(<DiscoverScreen onJumpIn={noop} />, {
      fail: ['banners', 'events', 'places'],
    });
    expect(text(tree)).toContain('Connection lost');
    const retry = tree.root.findByProps({
      accessibilityLabel:
        'Connection lost. Please check your internet connection and try again.',
    });
    await act(async () => retry.props.onPress());
    expect(text(tree)).toContain('Connection lost');
  });

  it('opens a place sheet route from a card', async () => {
    const tree = await mount(<DiscoverScreen onJumpIn={noop} played={[]} />);
    // Popular's third card: the rail mounts only its first cards until it is laid out.
    const card = tree.root.findAllByProps({
      accessibilityLabel: 'The Tree',
    })[0];
    await act(async () => card.props.onPress());
    expect(nav.route).toEqual({
      name: 'placeDetail',
      params: {
        placeId: 'tree',
        origin: { carousel: 'most_active', position: 2 },
      },
    });
  });

  it('walks the search flow to results and back', async () => {
    const tree = await mount(<DiscoverScreen onJumpIn={noop} played={[]} />);
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'Search' }).props.onPress(),
    );
    const input = () => tree.root.findByType(TextInput);
    await act(async () => input().props.onChangeText('Casa'));
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(text(tree)).toContain('Casa Rousto');
    await act(async () => input().props.onSubmitEditing());
    await act(async () => {});
    expect(text(tree)).toContain('Featured');
    await act(async () => input().props.onChangeText('zzzz'));
    await act(async () => input().props.onSubmitEditing());
    await act(async () => {});
    expect(text(tree)).toContain('No result found');
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'Back' }).props.onPress(),
    );
    expect(text(tree)).toContain('Discover');
  });

  it('searches without autocorrect, from home and from a category', async () => {
    const tree = await mount(<DiscoverScreen onJumpIn={noop} played={[]} />);
    const plain = () =>
      expect(tree.root.findByType(TextInput).props).toMatchObject({
        autoCorrect: false,
        autoCapitalize: 'none',
        spellCheck: false,
      });
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'Search' }).props.onPress(),
    );
    plain();
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'Back' }).props.onPress(),
    );
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'GAME' }).props.onPress(),
    );
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'Search' }).props.onPress(),
    );
    plain();
  });

  it('suggests the place at typed coordinates', async () => {
    const tree = await mount(<DiscoverScreen onJumpIn={noop} played={[]} />);
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'Search' }).props.onPress(),
    );
    await act(async () =>
      tree.root.findByType(TextInput).props.onChangeText('44,-48'),
    );
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(text(tree)).toContain('GolfCraft mini golf');
  });

  it('opens a category and searches inside it', async () => {
    const tree = await mount(<DiscoverScreen onJumpIn={noop} played={[]} />);
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'GAME' }).props.onPress(),
    );
    expect(text(tree)).toContain('Game');
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'Search' }).props.onPress(),
    );
    await act(async () =>
      tree.root.findByType(TextInput).props.onChangeText('casa'),
    );
    await act(async () => {
      jest.advanceTimersByTime(500);
    });
    expect(text(tree)).toContain('Casa');
  });
});

describe('sheet routes', () => {
  it('registers the three sheets', () => {
    for (const name of [
      'placeDetail',
      'eventDetail',
      'friendDetail',
    ] as const) {
      expect(getScreen(name)).toBeDefined();
    }
  });

  it('place sheet loads, toggles state and jumps in', async () => {
    const Place = getScreen('placeDetail')!;
    const tree = await mount(<Place params={{ placeId: 'meta' } as never} />);
    expect(text(tree)).toContain('Meta Residence Tower');
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'Like' }).props.onPress(),
    );
    expect(
      tree.root.findByProps({ accessibilityLabel: 'Like' }).props.selected,
    ).toBe(true);
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'Favorite' }).props.onPress(),
    );
    await act(async () =>
      tree.root.findByProps({ accessibilityLabel: 'JUMP IN' }).props.onPress(),
    );
    expect(nav.route.name).toBe('world');
  });

  it('event sheet toggles the reminder for upcoming events', async () => {
    const Event = getScreen('eventDetail')!;
    const tree = await mount(<Event params={{ eventId: 'crypto' } as never} />);
    expect(text(tree)).toContain('REMIND ME');
    await act(async () =>
      tree.root
        .findByProps({ accessibilityLabel: 'REMIND ME' })
        .props.onPress(),
    );
    expect(text(tree)).toContain('REMINDER SET');
  });

  it('event sheet jumps in when live; friend sheet jumps to their place', async () => {
    const Event = getScreen('eventDetail')!;
    const live = await mount(<Event params={{ eventId: 'chiri' } as never} />);
    expect(text(live)).toContain('JUMP IN');
    const Friend = getScreen('friendDetail')!;
    const friend = await mount(<Friend params={{ address: '0x0' } as never} />);
    await act(async () =>
      friend.root
        .findByProps({ accessibilityLabel: 'JUMP IN' })
        .props.onPress(),
    );
    expect(nav.route.name).toBe('world');
  });

  it('friend sheet shows the place actions only once the place has loaded', async () => {
    const Friend = getScreen('friendDetail')!;
    const tree = await mount(<Friend params={{ address: '0x0' } as never} />, {
      fail: ['placeDetail'],
    });
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'Like' }),
    ).toHaveLength(0);
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'JUMP IN' }).length,
    ).toBeGreaterThan(0);
  });

  it('closes itself when the item cannot load', async () => {
    const Place = getScreen('placeDetail')!;
    await mount(<Place params={{ placeId: 'missing' } as never} />);
    expect(nav.state.stack.length).toBe(1);
  });
});

describe('StoryScreen flag', () => {
  it('renders nothing while the flag is off, the stub when on', async () => {
    const off = await mount(
      <StoryScreen place={PLACES[0]} onBack={noop} onJump={noop} />,
    );
    expect(text(off)).not.toContain('Genesis Plaza');
    setFlags({ storyViewer: true });
    const on = await mount(
      <StoryScreen place={PLACES[0]} onBack={noop} onJump={noop} />,
    );
    expect(text(on)).toContain('Genesis Plaza');
    setFlags({ storyViewer: false });
  });
});

describe('FeatureBanners', () => {
  it.each(['button', 'arrow'])('the %s banner jumps straight in', async cta => {
    const onJump = jest.fn();
    const onOpen = jest.fn();
    const banner = BANNERS.find(b =>
      cta === 'button' ? b.cta === 'button' : b.cta !== 'button',
    )!;
    const tree = await mount(
      <FeatureBanners
        banners={[banner]}
        loading={false}
        onOpen={onOpen}
        onJump={onJump}
      />,
    );
    const jump = tree.root.findAll(
      n =>
        n.props.accessibilityLabel === 'JUMP IN' &&
        typeof n.props.onPress === 'function',
    );
    await act(async () => jump[0].props.onPress());
    expect(onJump).toHaveBeenCalledWith(banner);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('PlaceCard', () => {
  const stats = async (over: Partial<Place>) => {
    const tree = await mount(
      <PlaceCard place={{ ...PLACES[0], ...over }} onPress={noop} />,
    );
    const icons = (name: string) =>
      tree.root.findAll(n => n.props.name === name && n.props.size === 14);
    const values = tree.root
      .findAllByType(Text)
      .map(node => node.props.children)
      .filter(value => value !== PLACES[0].title);
    return {
      players: icons('players').length,
      likes: icons('like').length,
      values,
    };
  };

  it('shows players and likes only when above 0, as the sheet does', async () => {
    expect(await stats({ users: 42, likeRate: 0.91 })).toEqual({
      players: 1,
      likes: 1,
      values: ['42', '91%'],
    });
    expect(await stats({ users: 0, likeRate: 0.91 })).toEqual({
      players: 0,
      likes: 1,
      values: ['91%'],
    });
    expect(await stats({ users: 3, likeRate: 0 })).toEqual({
      players: 1,
      likes: 0,
      values: ['3'],
    });
    expect(await stats({ users: 0, likeRate: null })).toEqual({
      players: 0,
      likes: 0,
      values: [],
    });
  });
});

describe('Rail', () => {
  const rail = (state: RailState<Place>, onEnd?: () => void) =>
    mount(
      <Rail
        title="Popular"
        state={state}
        onEnd={onEnd}
        keyOf={place => place.id}
        renderItem={place => <Text>{place.title}</Text>}
      />,
    );
  const loadMore = (tree: ReactTestRenderer) =>
    tree.root.findAll(
      n =>
        typeof n.type === 'string' &&
        n.props.accessibilityLabel === t('DISCOVER_LOAD_MORE'),
    );

  it('mounts the first screen of cards and keeps them attached', async () => {
    const tree = await rail({
      status: 'ready',
      items: PLACES.slice(0, 8),
      hasMore: false,
    });
    const list = tree.root.findByType(FlatList);
    const cards = list.findAllByType(Text).map(node => node.props.children);
    expect(cards).toEqual(PLACES.slice(0, 3).map(place => place.title));
    expect(list.props.removeClippedSubviews).toBe(false);
    expect(loadMore(tree)).toHaveLength(0);
  });

  it('ends with the next-page card while there is more and asks for it at the end', async () => {
    const onEnd = jest.fn();
    const tree = await rail(
      { status: 'ready', items: PLACES.slice(0, 2), hasMore: true },
      onEnd,
    );
    expect(loadMore(tree)).toHaveLength(1);
    await act(async () =>
      tree.root.findByType(FlatList).props.onEndReached({ distanceFromEnd: 0 }),
    );
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('shows two skeletons while loading and asks for no page', async () => {
    const onEnd = jest.fn();
    const tree = await rail({ status: 'loading' }, onEnd);
    expect(tree.root.findAllByType(FlatList)).toHaveLength(0);
    expect(tree.root.findAllByType(DiscoverCardSkeleton)).toHaveLength(2);
    expect(loadMore(tree)).toHaveLength(0);
    expect(onEnd).not.toHaveBeenCalled();
  });
});

describe('CategoryChips', () => {
  it('the season tile shows its initial without an icon, and hides with nothing to list', async () => {
    const realFetch = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ en: 'Christmas', es: 'Navidad' }),
    })) as unknown as typeof fetch;
    setCoreForTests({
      ...createMockCore({ signedIn: true }),
      seasonalSkin: () => ({
        key: 'christmas',
        overlayUrl: 'https://cdn.test/o.png',
        ambientUrl: 'https://cdn.test/a.mp3',
        categoryIconUrl: 'https://cdn.test/i.png',
        categoryNamesUrl: 'https://cdn.test/n.json',
      }),
    });
    const tree = await mount(<CategoryChips onOpen={noop} />);
    expect(text(tree)).toContain('Christmas');
    const icon = tree.root.find(
      n => n.props.source?.uri === 'https://cdn.test/i.png',
    );
    await act(async () =>
      icon.props.onError({
        nativeEvent: { error: 'Failed', responseCode: 404 },
      }),
    );
    expect(text(tree)).toContain('"C"');
    // Checked once per season: mounting again (with the service down) keeps the tile.
    const again = await mount(<CategoryChips onOpen={noop} />, {
      fail: ['categoryPlaces'],
    });
    expect(text(again)).toContain('Christmas');
    setCoreForTests({
      ...createMockCore({ signedIn: true }),
      seasonalSkin: () => ({
        key: 'winter',
        overlayUrl: 'https://cdn.test/o.png',
        ambientUrl: 'https://cdn.test/a.mp3',
        categoryIconUrl: 'https://cdn.test/w.png',
        categoryNamesUrl: 'https://cdn.test/w.json',
      }),
    });
    const empty = await mount(<CategoryChips onOpen={noop} />, {
      fail: ['categoryPlaces'],
    });
    expect(text(empty)).not.toContain('winter');
    expect(text(empty)).not.toContain('Christmas');
    expect(text(empty)).toContain('GAME');
    global.fetch = realFetch;
  });
});
