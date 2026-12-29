import {
  BackHandler,
  Dimensions,
  Keyboard,
  PixelRatio,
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
import { setCoreForTests } from '../src/core';
import { createMockCore } from '../src/core/mock';
import { Control_Tags } from '../src/core/native';
import { CHAT_WIDTH, HINT_MS, pillarWidth } from '../src/hud/FocusMode';
import { CommandList, InputChat, space, u } from '@dcl/ui-native';
import { Hud } from '../src/hud/Hud';
import { HUD_SIZES, hudInsets } from '../src/hud/layout';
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

async function mount(api: HudApi, insets = metrics.insets) {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      <SafeAreaProvider initialMetrics={{ ...metrics, insets }}>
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
/** The window-wide layer that hosts the landscape typing field. */
const layerOf = (tree: ReactTestRenderer) =>
  ancestors(tree.root.findAllByType(InputChat)[1]).find(
    n => StyleSheet.flatten(n.props.style)?.position === 'absolute',
  ) as ReactTestInstance;
function ancestors(node: ReactTestInstance) {
  const list: ReactTestInstance[] = [];
  for (let n = node.parent; n; n = n.parent) {
    list.push(n);
  }
  return list;
}
/** The keyboard events, to every listener (the chat and its typing layer both follow them). */
function captureKeyboard() {
  const subs: Record<string, ((e: unknown) => void)[]> = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((
    name: string,
    cb: (e: unknown) => void,
  ) => {
    (subs[name] ||= []).push(cb);
    return { remove: noop };
  }) as never);
  return {
    show: (screenY: number, height: number) =>
      act(() =>
        subs.keyboardDidShow?.forEach(cb =>
          cb({ endCoordinates: { screenY, height } }),
        ),
      ),
    hide: () => act(() => subs.keyboardDidHide?.forEach(cb => cb({}))),
  };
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
    expect(text(tree)).toContain('Message Nearby…');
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
    expect(text(tree)).not.toContain('Message Nearby…');
    press(tree, 'Show chat');
    expect(text(tree)).toContain('Message Nearby…');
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
    expect(text(tree)).not.toContain('Message Nearby…');
    expect(text(tree)).toContain('Nearby');
  });

  it('draws the field as the DS Input/Chat, SEND only while writing', async () => {
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    const fields = () => tree.root.findAllByType(InputChat);
    expect(fields().map(f => f.props.size)).toEqual(['small']);
    expect(labelled(tree, 'SEND')).toHaveLength(0);
    press(tree, 'Message Nearby…');
    // Landscape: the column keeps its resting field and the typing one floats over the keyboard.
    expect(fields()[0].props.editable).toBe(false);
    expect(fields()[1].props.editable).not.toBe(false);
    expect(labelled(tree, 'SEND').length).toBeGreaterThan(0);
    expect(fields()[1].props.autoFocus).toBe(true);
    // No round arrow, no clear button.
    expect(labelled(tree, 'Close input')).toHaveLength(0);
    expect(labelled(tree, 'Send message')).toHaveLength(0);
  });

  it('floats the landscape typing field across the window above the keyboard', async () => {
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    press(tree, 'Message Nearby…');
    const layer = layerOf(tree);
    const style = StyleSheet.flatten(layer.props.style);
    // From the HUD's margin to the HUD's margin, as the typing chat's field.
    expect(style.left).toBeCloseTo(hudInsets(metrics.insets).left);
    expect(style.right).toBeCloseTo(hudInsets(metrics.insets).right);
    expect(style.bottom).toBeCloseTo(space.xs);
    const field = tree.root.findAllByType(InputChat)[1];
    expect(StyleSheet.flatten(field.props.style).height).toBeCloseTo(
      u(HUD_SIZES.chatTypingInputHeight / 2),
    );
  });

  it('hosts the typing field in a container that spans the window, not in the chat column', async () => {
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    press(tree, 'Message Nearby…');
    const field = tree.root.findAllByType(InputChat)[1];
    const widths = ancestors(field).map(
      n => StyleSheet.flatten(n.props.style)?.width,
    );
    // Hit-testing is clipped to the parent's frame: no ancestor is as narrow as the column.
    expect(widths).not.toContain(CHAT_WIDTH);
    const column = tree.root.findAll(
      n => StyleSheet.flatten(n.props.style)?.width === CHAT_WIDTH,
    )[0];
    expect(column.findAllByType(InputChat)).toHaveLength(1);
    // The layer lets touches through everywhere but the field and its list.
    expect(layerOf(tree).props.pointerEvents).toBe('box-none');
    expect(labelled(tree, 'Exit focus mode').length).toBeGreaterThan(0);
  });

  it('lifts the landscape suggestions with the field, above the keyboard', async () => {
    const keyboard = captureKeyboard();
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    press(tree, 'Message Nearby…');
    keyboard.show(360 - 200, 200);
    const field = tree.root.findAllByType(InputChat)[1];
    act(() => field.props.onChangeText('/'));
    const list = tree.root.findAllByType(CommandList);
    expect(list).toHaveLength(1);
    const layer = layerOf(tree);
    expect(StyleSheet.flatten(layer.props.style).bottom).toBeCloseTo(
      200 + space.xs,
    );
    // The list and the field share the lifted layer, the list first (above the field).
    expect(layer.findAllByType(CommandList)).toHaveLength(1);
    expect(layer.findAllByType(InputChat)).toHaveLength(1);
    const order = layer.findAll(
      n => n.type === CommandList || n.type === InputChat,
    );
    expect(order.map(n => n.type)).toEqual([CommandList, InputChat]);
  });

  it('scrolls the landscape suggestions from their first row, and a pick fills the field', async () => {
    const keyboard = captureKeyboard();
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    press(tree, 'Message Nearby…');
    keyboard.show(360 - 205, 205);
    act(() => tree.root.findAllByType(InputChat)[1].props.onChangeText('/'));
    const [list] = tree.root.findAllByType(CommandList);
    expect(list.props.items[0]).toBe('/goto');
    const scroller = ancestors(list).find(n => n.type === ScrollView);
    expect(scroller?.props.keyboardShouldPersistTaps).toBe('handled');
    expect(scroller?.props.bounces).toBe(false);
    expect(StyleSheet.flatten(scroller?.props.style)).toMatchObject({
      flexGrow: 0,
      flexShrink: 1,
    });
    act(() => list.props.onSelect(0));
    expect(
      tree.root.findAllByType(InputChat)[1].props.value.startsWith('/goto'),
    ).toBe(true);
  });

  it('keeps the draft from resting to typing and back', async () => {
    const keyboard = captureKeyboard();
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    press(tree, 'Message Nearby…');
    act(() => tree.root.findAllByType(InputChat)[1].props.onChangeText('hola'));
    keyboard.hide();
    expect(tree.root.findAllByType(InputChat)).toHaveLength(1);
    press(tree, 'Message Nearby…');
    expect(tree.root.findAllByType(InputChat)[1].props.value).toBe('hola');
  });

  it('lifts the portrait chat by the keyboard minus the home indicator inset', async () => {
    portrait();
    const keyboard = captureKeyboard();
    const { api, emit } = fakeApi();
    const tree = await mount(api, { top: 0, left: 0, right: 0, bottom: 34 });
    emit(open);
    press(tree, 'Message Nearby…');
    keyboard.show(800 - 300, 300);
    const field = tree.root.findAllByType(InputChat)[0];
    const lifted = ancestors(field).find(
      n => StyleSheet.flatten(n.props.style)?.marginBottom !== undefined,
    );
    expect(StyleSheet.flatten(lifted?.props.style).marginBottom).toBeCloseTo(
      300 - 34,
    );
  });

  it('brings back the jump-to-latest button when the docked chat is scrolled up', async () => {
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    const jump = () => labelled(tree, 'Go to the latest messages');
    expect(jump()).toHaveLength(0);
    const [list] = tree.root.findAllByType(ScrollView);
    act(() =>
      list.props.onScroll({
        nativeEvent: {
          contentOffset: { y: 0 },
          contentSize: { height: 1000 },
          layoutMeasurement: { height: 100 },
        },
      }),
    );
    expect(jump().length).toBeGreaterThan(0);
    press(tree, 'Go to the latest messages');
    expect(jump()).toHaveLength(0);
  });

  it('writes in the large field in portrait, with SEND and no overlay', async () => {
    portrait();
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    expect(tree.root.findAllByType(InputChat).map(f => f.props.size)).toEqual([
      'large',
    ]);
    press(tree, 'Message Nearby…');
    const [field] = tree.root.findAllByType(InputChat);
    expect(field.props.size).toBe('large');
    expect(field.props.editable).toBe(true);
    expect(labelled(tree, 'SEND').length).toBeGreaterThan(0);
  });

  it('has no header or Back handler of its own while docked', async () => {
    const add = jest.spyOn(BackHandler, 'addEventListener');
    const { api, emit } = fakeApi();
    const tree = await mount(api);
    emit(open);
    add.mockClear();
    press(tree, 'Message Nearby…');
    expect(labelled(tree, 'Close chat')).toHaveLength(0);
    // Only Focus Mode's own Back (leave / stop writing) is registered, never the chat's.
    expect(add.mock.calls.length).toBeLessThanOrEqual(1);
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
