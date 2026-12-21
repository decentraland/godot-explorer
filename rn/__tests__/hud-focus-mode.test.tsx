import { BackHandler, Dimensions, PixelRatio, StyleSheet } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { setCoreForTests } from '../src/core';
import { createMockCore } from '../src/core/mock';
import { Control_Tags } from '../src/core/native';
import { HINT_MS, pillarWidth } from '../src/hud/FocusMode';
import { space, u } from '@dcl/ui-native';
import { Hud } from '../src/hud/Hud';
import { HudApi, coreHudApi } from '../src/hud/hudApi';
import { setMenuOpen } from '../src/hud/hudSignals';
import { MOCK_PROFILES } from '../src/hud/mockProfiles';
import type { HudEvent } from '../src/hud/types';

const metrics = {
  frame: { x: 0, y: 0, width: 800, height: 360 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const noop = () => {};
const mounted: ReactTestRenderer[] = [];

type Sent = Parameters<HudApi['send']>[0];

function fakeApi() {
  const sent: Sent[] = [];
  const listeners = new Set<(e: HudEvent) => void>();
  const api: HudApi = {
    ...coreHudApi,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send: command => sent.push(command),
    enterWorld: noop,
    ownProfile: async () => MOCK_PROFILES[0],
    resolveProfile: async () => MOCK_PROFILES[1],
    nearby: async () => MOCK_PROFILES.slice(1),
  };
  const emit = (event: HudEvent) =>
    act(() => listeners.forEach(listener => listener(event)));
  return { api, sent, emit };
}

/** The video area's place on screen; the test renderer has no layout, so this stands in. */
const VIDEO = { x: 0, y: 0, width: 575, height: 360 };
// The preset's views share these native methods, and its `measureInWindow` never answers.
const nativeMethods = jest.requireActual(
  '@react-native/jest-preset/jest/MockNativeMethods',
).default;

async function mount(api: HudApi) {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>
        <Hud api={api} welcome={false} animate={false} />
      </SafeAreaProvider>,
    );
  });
  mounted.push(tree);
  return tree;
}

const text = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON());
const labelled = (tree: ReactTestRenderer, label: string) =>
  tree.root.findAll(n => n.props.accessibilityLabel === label);
function press(tree: ReactTestRenderer, label: string) {
  const [node] = labelled(tree, label).filter(
    n => typeof n.props.onPress === 'function',
  );
  act(() => node.props.onPress());
}
const focusRects = (sent: Sent[]) =>
  sent
    .filter(c => c.tag === Control_Tags.FocusMode)
    .map(c => (c.tag === Control_Tags.FocusMode ? c.inner.rect : null));

const landscape = () =>
  Dimensions.set({
    window: { width: 800, height: 360, scale: 2, fontScale: 1 },
  });
const portrait = () =>
  Dimensions.set({
    window: { width: 360, height: 800, scale: 2, fontScale: 1 },
  });

beforeEach(() => {
  landscape();
  setCoreForTests(createMockCore());
});
afterEach(() => {
  act(() => mounted.splice(0).forEach(tree => tree.unmount()));
  setMenuOpen(false);
  jest.useRealTimers();
  jest.restoreAllMocks();
  setCoreForTests(undefined);
});

const open = { type: 'focus_mode', data: { aspect: 16 / 9 } } as const;

describe('Focus Mode', () => {
  it('opens on the tapped video over the HUD, with the Nearby chat docked', async () => {
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    expect(labelled(tree, 'Menu').length).toBeGreaterThan(0);
    emit(open);
    expect(labelled(tree, 'Exit focus mode').length).toBeGreaterThan(0);
    expect(labelled(tree, 'Rotate screen').length).toBeGreaterThan(0);
    expect(labelled(tree, 'Menu')).toHaveLength(0);
    expect(text(tree)).toContain('Nearby');
    expect(text(tree)).toContain('Write a message');
    // The docked chat has no close button of its own: the header folds it.
    expect(labelled(tree, 'Close chat')).toHaveLength(0);
  });

  it('reports the video area to the engine in physical pixels', async () => {
    const { api, sent, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    const [hole] = tree.root.findAllByProps({ testID: 'focus-video' });
    jest
      .spyOn(nativeMethods, 'measureInWindow')
      .mockImplementation(((
        cb: (x: number, y: number, w: number, h: number) => void,
      ) => cb(VIDEO.x, VIDEO.y, VIDEO.width, VIDEO.height)) as never);
    act(() => hole.props.onLayout());
    const scale = PixelRatio.get();
    expect(focusRects(sent)).toEqual([
      {
        x: 0,
        y: 0,
        width: VIDEO.width * scale,
        height: VIDEO.height * scale,
      },
    ]);
  });

  it('leaves on the exit button and tells the engine', async () => {
    const { api, sent, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    press(tree, 'Exit focus mode');
    expect(focusRects(sent)).toEqual([undefined]);
    expect(labelled(tree, 'Menu').length).toBeGreaterThan(0);
  });

  it('closes without echoing when the core ends it', async () => {
    const { api, sent, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    emit({ type: 'focus_mode', data: null });
    expect(labelled(tree, 'Exit focus mode')).toHaveLength(0);
    expect(focusRects(sent)).toEqual([]);
  });

  it('shows the exit hint for five seconds', async () => {
    jest.useFakeTimers();
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    const hint = () =>
      tree.root.findAll(n => n.props.children === 'Exit focus mode');
    expect(hint().length).toBeGreaterThan(0);
    act(() => jest.advanceTimersByTime(HINT_MS));
    expect(hint()).toHaveLength(0);
  });

  it('folds the chat to the side and brings it back', async () => {
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    press(tree, 'Hide chat');
    expect(text(tree)).not.toContain('Write a message');
    press(tree, 'Show chat');
    expect(text(tree)).toContain('Write a message');
  });

  it('lays the chat under the video in portrait, folding it down', async () => {
    portrait();
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    const [video] = tree.root.findAllByProps({ testID: 'focus-video' });
    // The video takes the stream's aspect over the full width.
    expect(video.props.style.height).toBeCloseTo(360 / (16 / 9));
    press(tree, 'Hide chat');
    expect(text(tree)).not.toContain('Write a message');
    expect(text(tree)).toContain('Nearby');
  });

  it('leaves on the hardware back button', async () => {
    let back: (() => boolean) | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((
      _: string,
      cb: () => boolean,
    ) => {
      back = cb;
      return { remove: noop };
    }) as never);
    const { api, sent, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    act(() => {
      expect(back?.()).toBe(true);
    });
    expect(focusRects(sent)).toEqual([undefined]);
    expect(labelled(tree, 'Exit focus mode')).toHaveLength(0);
  });

  it('ends when the menu opens over it', async () => {
    const { api, sent, emit } = fakeApi();
    await mount(api);
    emit(open);
    act(() => setMenuOpen(true));
    expect(focusRects(sent)).toEqual([undefined]);
  });

  it('keeps the round buttons on the video when the engine leaves side bars', async () => {
    landscape();
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    // 16:9 in a 744 x 360 area (the chat folded): 52 dp of black on each side.
    expect(pillarWidth({ width: 744, height: 360 }, 16 / 9)).toBeCloseTo(52);
    expect(pillarWidth({ width: 555, height: 360 }, 16 / 9)).toBe(0);
    const [area] = tree.root.findAll(
      n => typeof n.props.onLayout === 'function' && !n.props.testID,
    );
    act(() =>
      area.props.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width: 744, height: 360 } },
      }),
    );
    const [controls] = tree.root.findAll(
      n =>
        n.props.pointerEvents === 'box-none' &&
        StyleSheet.flatten(n.props.style)?.justifyContent === 'space-between',
    );
    const style = StyleSheet.flatten(controls.props.style);
    expect(style.paddingLeft).toBeCloseTo(space['64'] + 52);
    expect(style.paddingRight).toBeCloseTo(space['64'] + 52);
  });

  it('lets the side bars give way so a vertical stream keeps both buttons on the row', async () => {
    landscape();
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit({ type: 'focus_mode', data: { aspect: 9 / 16 } });
    // 9:16 in 744 x 360 would leave 270.75 dp bars, more than the row can spare.
    expect(pillarWidth({ width: 744, height: 360 }, 9 / 16)).toBeCloseTo(
      270.75,
    );
    const [area] = tree.root.findAll(
      n => typeof n.props.onLayout === 'function' && !n.props.testID,
    );
    act(() =>
      area.props.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width: 744, height: 360 } },
      }),
    );
    const [controls] = tree.root.findAll(
      n =>
        n.props.pointerEvents === 'box-none' &&
        StyleSheet.flatten(n.props.style)?.justifyContent === 'space-between',
    );
    const style = StyleSheet.flatten(controls.props.style);
    const row = 744 - style.paddingLeft - style.paddingRight;
    expect(row).toBeGreaterThanOrEqual(2 * u(33) + space.md - 1e-6);
  });
});
