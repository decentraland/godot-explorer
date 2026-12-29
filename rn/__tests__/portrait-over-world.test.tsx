import { ReactElement } from 'react';
import { BackHandler, Dimensions } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BrandBackground, ScreenshotCard } from '@dcl/ui-native';
import { NavProvider } from '../src/app/NavProvider';
import { startAddEmail, closeAddEmail } from '../src/addEmail/store';
import { AddEmailFlow } from '../src/addEmail/AddEmailFlow';
import type { AddEmailApi } from '../src/addEmail/api';
import { setCoreForTests } from '../src/core';
import { createMockCore } from '../src/core/mock';
import { Control_Tags } from '../src/core/native';
import { ApiProvider } from '../src/discover/ApiContext';
import { createMockApi as createDiscoverMockApi } from '../src/discover/mockApi';
import { Hud } from '../src/hud/Hud';
import { setHudApi } from '../src/hud/activeApi';
import { HudApi, coreHudApi } from '../src/hud/hudApi';
import { setMenuOpen, setUiHidden } from '../src/hud/hudSignals';
import { MOCK_PROFILES } from '../src/hud/mockProfiles';
import { MenuDrawer } from '../src/menu/MenuDrawer';
import { setMenuApi } from '../src/menu/api';
import {
  closeMenu,
  openMenu,
  resetDrawerForTests,
  selectSection,
  useDrawerState,
} from '../src/menu/drawerState';
import { createMockApi } from '../src/menu/mockApi';
import { PortraitOverWorld } from '../src/platform/PortraitOverWorld';
import { setSettingsApi } from '../src/settings/api';
import { createMockApi as createSettingsMockApi } from '../src/settings/mockApi';

jest.mock('../src/platform/orientation', () => ({
  ...jest.requireActual('../src/platform/orientation'),
  setOrientation: jest.fn(),
}));
const { setOrientation } = jest.requireMock('../src/platform/orientation');

const control = jest.fn();
const mounted: ReactTestRenderer[] = [];
let windowSpy: jest.SpyInstance | undefined;

const addEmailApi: AddEmailApi = {
  needsEmail: async () => true,
  sendCode: async () => null,
  verify: async () => null,
  claimReward: async () => 'granted',
};
const hudApi: HudApi = {
  ...coreHudApi,
  subscribe: () => () => {},
  send: () => {},
  enterWorld: () => {},
  ownProfile: async () => MOCK_PROFILES[0],
  nearby: async () => [],
};

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
  });

/** Resizes the window as a rotation does, notifying `useWindowDimensions`. */
function turn(width: number, height: number) {
  const window = { width, height, scale: 2, fontScale: 1 };
  windowSpy ??= jest.spyOn(Dimensions, 'get');
  windowSpy.mockReturnValue(window);
  act(() => Dimensions.set({ window, screen: window }));
}

function mount(node: ReactElement): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 800, height: 360 },
          insets: { top: 0, left: 0, right: 0, bottom: 0 },
        }}
      >
        <ApiProvider api={createDiscoverMockApi()}>
          <NavProvider>{node}</NavProvider>
        </ApiProvider>
      </SafeAreaProvider>,
    );
  });
  mounted.push(tree);
  return tree;
}

const json = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON());
const covers = () =>
  control.mock.calls
    .map(([c]) => c)
    .filter(c => c.tag === Control_Tags.WorldCovered)
    .map(c => c.inner.covered);

function press(tree: ReactTestRenderer, label: string) {
  const node = tree.root.find(
    n =>
      (n.props.accessibilityLabel === label || n.props.children === label) &&
      !!n.props.onPress,
  );
  return act(async () => {
    node.props.onPress();
  });
}

/** The drawer's panel is hidden (display none), still mounted, while another flow covers the world. */
const drawerAway = (tree: ReactTestRenderer) =>
  tree.root.findAll(n =>
    [n.props.style].flat(4).some(s => s && s.display === 'none'),
  ).length > 0;

beforeEach(() => {
  setCoreForTests({ ...createMockCore({ signedIn: true }), control });
  setHudApi(hudApi);
  setMenuApi(createMockApi());
  setSettingsApi(createSettingsMockApi());
  setOrientation.mockClear();
  control.mockClear();
});

afterEach(() => {
  act(() => mounted.splice(0).forEach(tree => tree.unmount()));
  closeAddEmail();
  resetDrawerForTests();
  setMenuOpen(false);
  setUiHidden(false);
  setSettingsApi(null);
  windowSpy?.mockRestore();
  windowSpy = undefined;
  jest.restoreAllMocks();
});

describe('PortraitOverWorld', () => {
  it('covers the world over the brand background and gives it back on unmount', () => {
    const tree = mount(
      <PortraitOverWorld>
        <></>
      </PortraitOverWorld>,
    );
    expect(tree.root.findByType(BrandBackground).props.glow).toBe(true);
    expect(setOrientation).toHaveBeenLastCalledWith('portrait');
    expect(covers()).toEqual([true]);
    act(() => tree.unmount());
    mounted.pop();
    expect(setOrientation).toHaveBeenLastCalledWith('landscape');
    expect(covers()).toEqual([true, false]);
  });

  it('hides the HUD, including "Show interface" and its toasts, and keeps the player\'s hide-UI choice', async () => {
    const tree = mount(<Hud api={hudApi} welcome={false} />);
    await settle();
    expect(json(tree)).toContain('Chat');
    const over = mount(
      <PortraitOverWorld>
        <></>
      </PortraitOverWorld>,
    );
    expect(json(tree)).not.toContain('Chat');
    act(() => setUiHidden(true));
    expect(json(tree)).not.toContain('Show interface');
    act(() => over.unmount());
    mounted.pop();
    expect(json(tree)).toContain('Show interface');
    act(() => setUiHidden(false));
    expect(json(tree)).toContain('Chat');
  });
});

describe.each(['Add Email', 'Report bug'])('%s over the world', flow => {
  // The bug form starts from the Discover panel's kebab; Add Email from a page over the world
  // while the drawer is on Social > Requests.
  const panel =
    flow === 'Report bug' ? 'discover/undefined' : 'social/requests';
  let back: (() => boolean) | undefined;
  let drawer = '';

  function Probe() {
    const { section, socialTab } = useDrawerState();
    drawer = `${section}/${socialTab}`;
    return null;
  }

  async function open() {
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((
      _event: string,
      handler: () => boolean,
    ) => {
      back = handler;
      return { remove: () => (back = undefined) };
    }) as never);
    const tree = mount(
      <>
        <Probe />
        <Hud api={hudApi} welcome={false} />
        <MenuDrawer navigate={jest.fn()} />
        <AddEmailFlow api={addEmailApi} />
      </>,
    );
    act(() => openMenu(flow === 'Report bug' ? 'discover' : 'social'));
    if (flow === 'Add Email') {
      act(() => selectSection('social', 'requests'));
    }
    await settle();
    if (flow === 'Add Email') {
      turn(800, 360);
      act(() => startAddEmail('settings'));
      turn(360, 800);
    } else {
      await press(tree, 'More options');
      await press(tree, 'Report bug');
    }
    await settle();
    return tree;
  }

  it('shows only the brand background and the modal', async () => {
    const tree = await open();
    expect(tree.root.findAllByType(BrandBackground)).toHaveLength(1);
    expect(tree.root.findByType(BrandBackground).props.glow).toBe(true);
    expect(setOrientation).toHaveBeenLastCalledWith('portrait');
    expect(covers()).toEqual([true]);
    expect(json(tree)).not.toContain('"Chat"');
    expect(json(tree)).not.toContain('More options');
    if (flow === 'Add Email') {
      expect(json(tree)).toContain('Add my email');
      expect(drawerAway(tree)).toBe(true);
    } else {
      expect(json(tree)).toContain('Bug Report');
    }
  });

  it.each(['cancel', 'android back', 'unmount'])(
    'restores landscape, the world and the same panel and tab on %s',
    async exit => {
      const tree = await open();
      expect(covers()).toEqual([true]);
      if (exit === 'unmount') {
        act(() => tree.unmount());
        mounted.pop();
      } else if (flow === 'Report bug' && exit === 'android back') {
        act(() => {
          back?.();
        });
      } else {
        if (exit === 'android back') {
          const dialog = tree.root.findAll(
            n =>
              n.props.visible && typeof n.props.onRequestClose === 'function',
          )[0];
          act(() => dialog.props.onRequestClose());
        } else {
          await press(tree, 'CANCEL');
        }
        if (flow === 'Add Email') {
          // The card goes first on iOS; the flow ends once its Modal has dismissed.
          const dialog = tree.root.findAll(
            n => typeof n.props.onDismiss === 'function',
          )[0];
          act(() => dialog?.props.onDismiss());
        }
      }
      await settle();
      expect(covers()).toEqual([true, false]);
      expect(setOrientation).toHaveBeenLastCalledWith('landscape');
      expect(drawer).toBe(panel);
      if (exit !== 'unmount') {
        expect(drawerAway(tree)).toBe(false);
        expect(tree.root.findAllByType(BrandBackground)).toHaveLength(0);
        expect(json(tree)).not.toContain('Bug Report');
        expect(json(tree)).not.toContain('Add my email');
      }
    },
  );
});

describe('the kebab Report bug takes the world frame before covering the world', () => {
  let resolve!: (uri: string) => void;
  const capture = jest.fn(() => new Promise<string>(r => (resolve = r)));
  const shots = (tree: ReactTestRenderer) =>
    tree.root
      .findAllByType(ScreenshotCard)
      .map(card => card.props.image?.uri)
      .filter(Boolean);

  async function pressReport(wait = settle) {
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    act(() => openMenu('discover'));
    await wait();
    await press(tree, 'More options');
    await press(tree, 'Report bug');
    return tree;
  }

  beforeEach(() => {
    capture.mockClear();
    setMenuApi({ ...createMockApi(), captureScreenshot: capture });
  });

  it('covers only once the capture resolved, and attaches it', async () => {
    const tree = await pressReport();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(covers()).toEqual([]);
    expect(setOrientation).not.toHaveBeenCalled();
    await act(async () => resolve('file:///landscape.jpg'));
    expect(covers()).toEqual([true]);
    expect(shots(tree)).toEqual(['file:///landscape.jpg']);
  });

  it('opens without a picture when the cap passes, and ignores the late one', async () => {
    jest.useFakeTimers();
    try {
      const tree = await pressReport(() => act(async () => undefined));
      await act(async () => jest.advanceTimersByTime(700));
      expect(covers()).toEqual([true]);
      expect(shots(tree)).toEqual([]);
      await act(async () => resolve('file:///late.jpg'));
      expect(shots(tree)).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a second press while waiting opens one form', async () => {
    const tree = await pressReport();
    await press(tree, 'More options');
    await press(tree, 'Report bug');
    expect(capture).toHaveBeenCalledTimes(1);
    await act(async () => resolve('file:///landscape.jpg'));
    expect(covers()).toEqual([true]);
    expect(tree.root.findAllByType(BrandBackground)).toHaveLength(1);
  });

  it('closing the menu while waiting opens nothing', async () => {
    const tree = await pressReport();
    act(() => closeMenu());
    await settle();
    await act(async () => resolve('file:///landscape.jpg'));
    expect(covers()).toEqual([]);
    expect(setOrientation).not.toHaveBeenCalled();
    expect(tree.root.findAllByType(BrandBackground)).toHaveLength(0);
  });
});
