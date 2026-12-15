import { ScrollView } from 'react-native';
import {
  act,
  create,
  ReactTestInstance,
  ReactTestRenderer,
} from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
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
const closeX = () =>
  tree.root.findAll(
    node =>
      node.props.accessibilityRole === 'button' &&
      node.props.accessibilityLabel === t('DISCOVER_CLOSE'),
  );

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

describe('place sheet, expanded', () => {
  it('a pull down at the top of its scroll drags the sheet and closes it', async () => {
    const onClose = await open('expanded');
    expect(closeX().length).toBeGreaterThan(0);
    expect(drag(content(), 100, [120, 700, 1300])).toBe(true);
    expect(onClose).toHaveBeenCalled();
  });

  it('a shorter pull collapses it', async () => {
    const onClose = await open('expanded');
    expect(drag(content(), 100, [120, 400, 600])).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(closeX()).toHaveLength(0);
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
  it('a drag up on its content expands it', async () => {
    await open('collapsed');
    expect(closeX()).toHaveLength(0);
    expect(drag(content(), 900, [880, 400, 300])).toBe(true);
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
    expect(drag(footer[0], 400, [420, 1000, 1200])).toBe(true);
    expect(onClose).toHaveBeenCalled();
  });
});
