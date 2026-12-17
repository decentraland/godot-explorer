import { Animated, ScrollView, StyleSheet } from 'react-native';
import { backIntercepted } from '../src/app/backInterceptors';
import {
  act,
  create,
  ReactTestInstance,
  ReactTestRenderer,
} from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { u } from '@dcl/ui-native';
import { PLACES } from '../src/discover/mockData';
import { PlaceSheet } from '../src/discover/PlaceSheet';
import type { SheetSnap } from '../src/discover/SheetShell';
import { t } from '../src/i18n';

const metrics = {
  frame: { x: 0, y: 0, width: 360, height: 800 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const noop = () => {};

// One finger as the responder system records it; a second between events, so a release carries no fling.
let clock = 0;
let lastY = 0;
function touch(y: number) {
  clock += 1000;
  const event = {
    nativeEvent: { touches: [{}], changedTouches: [{}], pageX: 100, pageY: y },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: clock,
      touchBank: [
        {
          touchActive: true,
          startPageX: 100,
          startPageY: y,
          startTimeStamp: 0,
          currentPageX: 100,
          currentPageY: y,
          currentTimeStamp: clock,
          previousPageX: 100,
          previousPageY: lastY,
          previousTimeStamp: clock - 1000,
        },
      ],
    },
  };
  lastY = y;
  return event;
}

/** Puts a finger down at `from` and moves it to `to`; false when `node` left the move to what is
 * under it. The capture handler always runs first, as the responder system does. */
function press(node: ReactTestInstance, from: number, to: number) {
  lastY = from;
  node.props.onStartShouldSetResponderCapture(touch(from));
  const first = touch(to);
  if (
    !node.props.onMoveShouldSetResponderCapture(first) &&
    !node.props.onMoveShouldSetResponder(first)
  ) {
    return false;
  }
  act(() => node.props.onResponderGrant(first));
  return true;
}
const moveTo = (node: ReactTestInstance, y: number) =>
  act(() => node.props.onResponderMove(touch(y)));
const release = (node: ReactTestInstance) =>
  act(() => node.props.onResponderRelease(touch(lastY)));

/** A whole drag: down at `from`, through `path`, then up. */
function drag(node: ReactTestInstance, from: number, path: number[]) {
  if (!press(node, from, path[0])) {
    return false;
  }
  path.slice(1).forEach(y => moveTo(node, y));
  release(node);
  return true;
}

const detail = {
  place: PLACES.find(place => place.id === 'meta')!,
  favorite: false,
  vote: null,
  downloadMb: null,
};

let tree: ReactTestRenderer;
async function open(initial: SheetSnap, onClose = jest.fn()) {
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>
        <PlaceSheet
          detail={detail}
          initial={initial}
          onClose={onClose}
          onJumpIn={noop}
          onShare={noop}
          onFavorite={noop}
          onVote={noop}
        />
      </SafeAreaProvider>,
    );
  });
  // The Reduce Motion answer, then past the slide-in.
  await act(async () => {});
  act(() => jest.advanceTimersByTime(3000));
  return onClose;
}

const host = (match: (node: ReactTestInstance) => boolean) =>
  tree.root.findAll(node => typeof node.type === 'string' && match(node));
// The scrolling content: the part of the sheet that holds the scroll view.
const content = () =>
  host(
    node =>
      typeof node.props.onMoveShouldSetResponderCapture === 'function' &&
      node.findAll(inner => inner.props.scrollEnabled !== undefined).length > 0,
  )[0];
const scroll = () => tree.root.findByType(ScrollView);
// How far the sheet sits below its full-height position (its own translateY, 0 expanded).
const sheetY = () =>
  host(n => StyleSheet.flatten(n.props.style)?.transform !== undefined).map(
    n => StyleSheet.flatten(n.props.style).transform[0].translateY,
  )[0] as number;
const shows = (text: string) => JSON.stringify(tree.toJSON()).includes(text);
const closeX = () =>
  tree.root.findAll(
    node =>
      node.props.accessibilityRole === 'button' &&
      node.props.accessibilityLabel === t('APP_CLOSE'),
  );

/** The sheet stays mounted past `trigger`, slides down through in-between positions, and only then calls `onClose`. */
function leavesBySliding(onClose: jest.Mock, trigger: () => void) {
  const rest = sheetY();
  const spring = jest.spyOn(Animated, 'spring');
  act(trigger);
  expect(onClose).not.toHaveBeenCalled();
  const seen = new Set<number>();
  spring.mock.calls.forEach(([value]) =>
    (value as Animated.Value).addListener(({ value: y }) => seen.add(y)),
  );
  for (let i = 0; i < 200 && !onClose.mock.calls.length; i++) {
    act(() => jest.advanceTimersByTime(16));
  }
  spring.mockRestore();
  const between = [...seen].filter(y => y > rest && y < 800);
  expect(between.length).toBeGreaterThan(5);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(sheetY()).toBeGreaterThanOrEqual(790);
}
const scrim = () =>
  tree.root.findAll(
    node =>
      node.props.accessibilityLabel === t('DISCOVER_CLOSE') &&
      typeof node.props.onPress === 'function',
  )[0];

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

describe('place sheet, expanded', () => {
  it('the X slides it down before it leaves', async () => {
    const onClose = await open('expanded');
    leavesBySliding(onClose, () => closeX()[0].props.onPress());
  });

  it('a swipe down at the top of its scroll collapses it, one step, however long', async () => {
    const onClose = await open('expanded');
    expect(closeX().length).toBeGreaterThan(0);
    expect(drag(content(), 100, [120, 700, 1300])).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(closeX()).toHaveLength(0);
  });

  it('a short pull does nothing', async () => {
    await open('expanded');
    expect(drag(content(), 100, [110, 118])).toBe(true);
    expect(closeX().length).toBeGreaterThan(0);
    expect(sheetY()).toBe(0);
  });

  it('a swipe up does not change the snap', async () => {
    await open('expanded');
    drag(content(), 600, [580, 300]);
    expect(closeX().length).toBeGreaterThan(0);
    expect(sheetY()).toBe(0);
  });

  it('scrolled down, the scroll keeps the pull until it is back at the top', async () => {
    await open('expanded');
    expect(scroll().props.scrollEnabled).toBe(false);
    act(() =>
      scroll().props.onScroll({ nativeEvent: { contentOffset: { y: 120 } } }),
    );
    expect(scroll().props.scrollEnabled).toBe(true);
    expect(drag(content(), 100, [120, 400])).toBe(false);
    act(() =>
      scroll().props.onScrollEndDrag({
        nativeEvent: { contentOffset: { y: 0 } },
      }),
    );
    expect(scroll().props.scrollEnabled).toBe(false);
    expect(drag(content(), 100, [120, 400])).toBe(true);
  });

  it('a push up at the top scrolls the content, with the native scroll off until the finger lifts', async () => {
    await open('expanded');
    act(() => {
      scroll().props.onLayout({ nativeEvent: { layout: { height: 500 } } });
      scroll().props.onContentSizeChange(750, 1200);
    });
    const scrollTo = scroll().instance.scrollTo as jest.Mock;
    scrollTo.mockClear();
    const node = content();
    expect(press(node, 600, 580)).toBe(true);
    moveTo(node, 400);
    expect(scrollTo).toHaveBeenCalledWith({ y: 180, animated: false });
    // The scroll view reports that JS-driven move while the finger is still down.
    act(() =>
      scroll().props.onScroll({ nativeEvent: { contentOffset: { y: 180 } } }),
    );
    expect(scroll().props.scrollEnabled).toBe(false);
    release(node);
    expect(scrollTo).toHaveBeenLastCalledWith({
      y: expect.any(Number),
      animated: true,
    });
    expect(scroll().props.scrollEnabled).toBe(true);
    expect(closeX().length).toBeGreaterThan(0);
  });
});

describe('place sheet, collapsed', () => {
  it('a one-line title shortens the sheet by 15 dp, the Name-Fav row down to the heart', async () => {
    await open('collapsed');
    const title = host(
      n =>
        typeof n.props.onLayout === 'function' &&
        n.findAll(c => c.props.children === detail.place.title).length > 0,
    ).pop()!;
    const rest = (lineHeights: number) => {
      act(() =>
        title.props.onLayout({
          nativeEvent: { layout: { height: lineHeights } },
        }),
      );
      act(() => jest.advanceTimersByTime(3000));
      return sheetY();
    };
    const two = rest(u(51));
    const one = rest(u(25.5));
    expect(one - two).toBeCloseTo(u(15), 0);
  });

  it('a swipe up on its content expands it and shows what was under the card', async () => {
    await open('collapsed');
    expect(closeX()).toHaveLength(0);
    expect(shows('Own your home in Metaverse')).toBe(false);
    expect(drag(content(), 900, [880, 400, 300])).toBe(true);
    expect(closeX().length).toBeGreaterThan(0);
    expect(shows('Own your home in Metaverse')).toBe(true);
    act(() => jest.advanceTimersByTime(3000));
    expect(sheetY()).toBe(0);
  });

  it('a swipe down on its content closes it', async () => {
    const onClose = await open('collapsed');
    leavesBySliding(onClose, () => {
      expect(drag(content(), 400, [420, 700, 800])).toBe(true);
    });
  });

  it('a tap on the backdrop slides it down before it leaves', async () => {
    const onClose = await open('collapsed');
    leavesBySliding(onClose, () => scrim().props.onPress());
  });

  it('Android back slides it down before it leaves', async () => {
    const onClose = await open('collapsed');
    leavesBySliding(onClose, () => expect(backIntercepted()).toBe(true));
  });

  it('a short drag moves nothing and neither expands nor collapses it', async () => {
    const onClose = await open('collapsed');
    const rest = sheetY();
    expect(rest).toBeGreaterThan(0);
    for (const path of [
      [900, 890, 880],
      [400, 410, 412],
    ]) {
      expect(drag(content(), path[0], path.slice(1))).toBe(true);
    }
    expect(closeX()).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
    expect(sheetY()).toBe(rest);
  });

  it('nothing follows the finger while it is down', async () => {
    await open('collapsed');
    const rest = sheetY();
    const node = content();
    expect(press(node, 900, 880)).toBe(true);
    for (const y of [700, 500, 300]) {
      moveTo(node, y);
      act(() => jest.advanceTimersByTime(100));
      expect(sheetY()).toBe(rest);
    }
    expect(closeX()).toHaveLength(0);
    release(node);
    expect(closeX().length).toBeGreaterThan(0);
  });

  it('a drag down on the buttons closes it, and the buttons still take taps', async () => {
    const onClose = await open('collapsed');
    const footer = host(
      node =>
        typeof node.props.onMoveShouldSetResponder === 'function' &&
        node.findAll(inner => inner.props.accessibilityLabel === 'JUMP IN')
          .length > 0,
    );
    expect(footer).toHaveLength(1);
    expect(footer[0].props.onStartShouldSetResponderCapture(touch(400))).toBe(
      false,
    );
    leavesBySliding(onClose, () => {
      expect(drag(footer[0], 400, [420, 1000, 1200])).toBe(true);
    });
  });
});
