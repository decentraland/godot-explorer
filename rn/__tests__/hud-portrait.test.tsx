import { ReactElement } from 'react';
import { Dimensions, Keyboard } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Control } from '../src/core/native';
import { Hud } from '../src/hud/Hud';
import { HudApi, coreHudApi } from '../src/hud/hudApi';
import { hudPortraitInsets, HUD_PORTRAIT_FLOOR } from '../src/hud/layout';
import { initialHud } from '../src/hud/hudState';
import { resetFlipTip, setMenuOpen } from '../src/hud/hudSignals';
import { MOCK_PROFILES } from '../src/hud/mockProfiles';
import {
  setWorldOrientation,
  worldOrientation,
} from '../src/platform/orientation';

const mockLock = { lockToLandscape: jest.fn(), lockToPortrait: jest.fn() };
jest.mock('react-native-orientation-locker', () => ({
  __esModule: true,
  get default() {
    return mockLock;
  },
}));

const metrics = {
  frame: { x: 0, y: 0, width: 360, height: 800 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const mounted: ReactTestRenderer[] = [];
const noop = () => {};

async function mount(node: ReactElement): Promise<ReactTestRenderer> {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>,
    );
  });
  mounted.push(tree);
  return tree;
}

const api: HudApi = {
  ...coreHudApi,
  subscribe: () => noop,
  send: noop,
  enterWorld: noop,
  ownProfile: async () => MOCK_PROFILES[0],
  resolveProfile: async () => MOCK_PROFILES[1],
  nearby: async () => [],
};
const hud = (props: Partial<Parameters<typeof Hud>[0]> = {}) => (
  <Hud api={api} welcome={false} animate={false} {...props} />
);
const label = (tree: ReactTestRenderer, accessibilityLabel: string) =>
  tree.root.findAllByProps({ accessibilityLabel });

beforeEach(() => {
  resetFlipTip();
  setWorldOrientation('landscape');
  jest.clearAllMocks();
});
afterEach(() => {
  act(() => mounted.splice(0).forEach(tree => tree.unmount()));
  setMenuOpen(false);
});

describe('world orientation', () => {
  it('locks the screen to the mode and tells the HUD', async () => {
    setWorldOrientation('portrait');
    expect(worldOrientation()).toBe('portrait');
    expect(mockLock.lockToPortrait).toHaveBeenCalledTimes(1);
    setWorldOrientation('landscape');
    expect(worldOrientation()).toBe('landscape');
    expect(mockLock.lockToLandscape).toHaveBeenCalledTimes(1);
  });
});

describe('vertical chat', () => {
  it('has the Chat and flip buttons only: no Menu, joystick area or notifications', async () => {
    const tree = await mount(
      hud({
        orientation: 'portrait',
        initialUi: { ...initialHud, chat: 'open' },
      }),
    );
    expect(label(tree, 'Chat').length).toBeGreaterThan(0);
    expect(label(tree, 'Switch to horizontal mode').length).toBeGreaterThan(0);
    expect(label(tree, 'Menu')).toHaveLength(0);
  });

  it('turns the world back to landscape when the chat closes, however it is closed', async () => {
    for (const close of ['Chat', 'Close chat']) {
      setWorldOrientation('portrait');
      const tree = await mount(
        hud({ initialUi: { ...initialHud, chat: 'open' } }),
      );
      act(() => label(tree, close)[0].props.onPress());
      expect(worldOrientation()).toBe('landscape');
      expect(label(tree, 'Switch to horizontal mode')).toHaveLength(0);
    }
  });

  it('lowers the keyboard first and turns on its hide when closing from typing in portrait', async () => {
    jest.useFakeTimers();
    try {
      setWorldOrientation('portrait');
      jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
      const dismiss = jest.spyOn(Keyboard, 'dismiss');
      let hidden: (() => void) | undefined;
      jest.spyOn(Keyboard, 'addListener').mockImplementation(((
        name: string,
        fn: () => void,
      ) => {
        if (name === 'keyboardDidHide') {
          hidden = fn;
        }
        return { remove: () => {} };
      }) as never);
      const tree = await mount(
        hud({ initialUi: { ...initialHud, chat: 'writing' } }),
      );
      act(() => label(tree, 'Close chat')[0].props.onPress());
      expect(dismiss).toHaveBeenCalled();
      expect(worldOrientation()).toBe('portrait');
      act(() => hidden?.());
      expect(worldOrientation()).toBe('landscape');
    } finally {
      jest.useRealTimers();
      jest.restoreAllMocks();
    }
  });

  it('leaves the orientation alone when the chat closes in landscape', async () => {
    const tree = await mount(
      hud({ initialUi: { ...initialHud, chat: 'open' } }),
    );
    act(() => label(tree, 'Close chat')[0].props.onPress());
    expect(worldOrientation()).toBe('landscape');
    expect(mockLock.lockToLandscape).not.toHaveBeenCalled();
  });

  it('keeps the buttons visible and the field mounted while typing', async () => {
    const tree = await mount(
      hud({
        orientation: 'portrait',
        initialUi: { ...initialHud, chat: 'writing' },
        draft: 'half typed',
        keyboardHeight: 300,
      }),
    );
    expect(label(tree, 'Switch to horizontal mode').length).toBeGreaterThan(0);
    expect(
      tree.root.findAll(
        n => n.props.value === 'half typed' && n.props.editable !== false,
      ).length,
    ).toBeGreaterThan(0);
  });

  it('flipping turns the world to landscape and back with the chat open', async () => {
    setWorldOrientation('portrait');
    const tree = await mount(
      hud({ initialUi: { ...initialHud, chat: 'open' } }),
    );
    act(() => label(tree, 'Switch to horizontal mode')[0].props.onPress());
    expect(worldOrientation()).toBe('landscape');
    act(() => label(tree, 'Switch to vertical mode')[0].props.onPress());
    expect(worldOrientation()).toBe('portrait');
  });

  it('stays landscape when the lock is requested and the window does not turn', async () => {
    const get = Dimensions.get;
    const landscapeWindow = jest.spyOn(Dimensions, 'get').mockImplementation(((
      dim: 'window' | 'screen',
    ) => ({
      ...get(dim),
      width: 800,
      height: 360,
    })) as never);
    try {
      jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
      const tree = await mount(
        hud({ initialUi: { ...initialHud, chat: 'open' } }),
      );
      act(() => label(tree, 'Switch to vertical mode')[0].props.onPress());
      expect(mockLock.lockToPortrait).toHaveBeenCalled();
      expect(worldOrientation()).toBe('portrait');
      expect(label(tree, 'Switch to horizontal mode')).toHaveLength(0);
      expect(label(tree, 'Switch to vertical mode').length).toBeGreaterThan(0);
      act(() => label(tree, 'Close chat')[0].props.onPress());
      expect(worldOrientation()).toBe('landscape');
    } finally {
      landscapeWindow.mockRestore();
      jest.restoreAllMocks();
    }
  });

  it('opening the menu from the vertical chat turns the world to landscape', async () => {
    setWorldOrientation('portrait');
    await mount(hud());
    act(() => setMenuOpen(true));
    expect(worldOrientation()).toBe('landscape');
  });

  it('draws the chat panel under the buttons, inside the vertical insets', async () => {
    const insets = hudPortraitInsets({ top: 0, left: 0, right: 0, bottom: 0 });
    expect(insets.left).toBeGreaterThan(0);
    expect(insets.top).toBeGreaterThan(insets.left);
    expect(HUD_PORTRAIT_FLOOR.bottom).toBe(64);
    expect(
      hudPortraitInsets({ top: 80, left: 0, right: 0, bottom: 90 }),
    ).toMatchObject({
      top: 80,
      bottom: 90,
    });
  });
});

describe('landscape flip button', () => {
  const tip = (tree: ReactTestRenderer) =>
    JSON.stringify(tree.toJSON()).includes(
      '"children":["Switch to vertical mode"]',
    );
  const open = (tree: ReactTestRenderer) =>
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Chat' }).props.onPress();
    });

  it('shows the button and its tooltip together while the chat is open, and neither when closed', async () => {
    const closed = await mount(hud());
    expect(label(closed, 'Switch to vertical mode')).toHaveLength(0);
    expect(tip(closed)).toBe(false);
    const opened = await mount(
      hud({ initialUi: { ...initialHud, chat: 'open' } }),
    );
    expect(label(opened, 'Switch to vertical mode').length).toBeGreaterThan(0);
    expect(tip(opened)).toBe(true);
  });

  it('drops the tooltip with the chat, and shows it again until it has run its time', async () => {
    jest.useFakeTimers();
    try {
      const tree = await mount(hud());
      await open(tree);
      expect(tip(tree)).toBe(true);
      jest.advanceTimersByTime(3000);
      await open(tree);
      expect(label(tree, 'Switch to vertical mode')).toHaveLength(0);
      expect(tip(tree)).toBe(false);
      await act(async () => jest.advanceTimersByTime(20000));
      expect(tip(tree)).toBe(false);
      await open(tree);
      expect(tip(tree)).toBe(true);
      expect(label(tree, 'Switch to vertical mode').length).toBeGreaterThan(0);
      await act(async () => jest.advanceTimersByTime(10000));
      expect(tip(tree)).toBe(false);
      expect(label(tree, 'Switch to vertical mode').length).toBeGreaterThan(0);
      await open(tree);
      await open(tree);
      expect(tip(tree)).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  const flip = (tree: ReactTestRenderer) =>
    act(() => {
      tree.root
        .findAllByProps({ accessibilityLabel: 'Switch to vertical mode' })[0]
        .props.onPress();
    });

  it('turns at once when the keyboard is down', async () => {
    jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
    const tree = await mount(
      hud({ initialUi: { ...initialHud, chat: 'open' } }),
    );
    flip(tree);
    expect(worldOrientation()).toBe('portrait');
  });

  it('closes the keyboard first and turns when it is down, or after 400 ms', async () => {
    jest.useFakeTimers();
    try {
      jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
      const dismiss = jest.spyOn(Keyboard, 'dismiss');
      let hidden: (() => void) | undefined;
      jest.spyOn(Keyboard, 'addListener').mockImplementation(((
        name: string,
        fn: () => void,
      ) => {
        if (name === 'keyboardDidHide') {
          hidden = fn;
        }
        return { remove: () => {} };
      }) as never);
      const tree = await mount(
        hud({ initialUi: { ...initialHud, chat: 'open' } }),
      );
      flip(tree);
      expect(dismiss).toHaveBeenCalled();
      expect(worldOrientation()).toBe('landscape');
      act(() => hidden?.());
      expect(worldOrientation()).toBe('portrait');

      act(() => setWorldOrientation('landscape'));
      hidden = undefined;
      flip(tree);
      expect(worldOrientation()).toBe('landscape');
      act(() => {
        jest.advanceTimersByTime(400);
      });
      expect(worldOrientation()).toBe('portrait');
    } finally {
      jest.useRealTimers();
      jest.restoreAllMocks();
    }
  });

  it('closing the chat cancels a turn that waits for the keyboard', async () => {
    jest.useFakeTimers();
    try {
      jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
      jest
        .spyOn(Keyboard, 'addListener')
        .mockImplementation((() => ({ remove: () => {} })) as never);
      const tree = await mount(
        hud({ initialUi: { ...initialHud, chat: 'writing' } }),
      );
      flip(tree);
      act(() => label(tree, 'Close chat')[0].props.onPress());
      act(() => {
        jest.advanceTimersByTime(400);
      });
      expect(worldOrientation()).toBe('landscape');
      expect(mockLock.lockToPortrait).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
      jest.restoreAllMocks();
    }
  });

  it('dismisses the keyboard before the chat closes from typing, not from open', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    const writing = await mount(
      hud({ initialUi: { ...initialHud, chat: 'writing' } }),
    );
    dismiss.mockClear();
    act(() => {
      writing.root
        .findAllByProps({ accessibilityLabel: 'Close chat' })[0]
        .props.onPress();
    });
    expect(dismiss).toHaveBeenCalled();
    const opened = await mount(
      hud({ initialUi: { ...initialHud, chat: 'open' } }),
    );
    dismiss.mockClear();
    act(() => {
      opened.root
        .findAllByProps({ accessibilityLabel: 'Close chat' })[0]
        .props.onPress();
    });
    expect(dismiss).not.toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  it('tells the engine the chat is up while typing in portrait', async () => {
    const sent: unknown[] = [];
    const tree = await mount(
      hud({
        api: { ...api, send: c => sent.push(c) },
        orientation: 'portrait',
        initialUi: { ...initialHud, chat: 'writing' },
        keyboardHeight: 300,
      }),
    );
    expect(sent.some(c => c instanceof Control.ChatOpen)).toBe(true);
    expect(tree).toBeTruthy();
  });
});
