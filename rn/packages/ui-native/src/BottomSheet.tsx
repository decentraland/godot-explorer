import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import {
  Animated,
  Easing,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { SheetGlow } from './Sheet';
import { colors, elevation, radius, space } from './tokens';
import {
  DEFAULT_SNAP_CONFIG,
  Snap,
  SnapConfig,
  snapHeights,
} from './sheetMath';
import { u } from './scale';

const ORDER: Snap[] = ['peek', 'half', 'full'];

/** A swipe this long moves the sheet one snap. 1.x asked for 50 px; half of that still reads as a
 * swipe, and a shorter drag that is still moving fast is taken as one too. */
const DRAG_STEP_DP = 24;
/** dp/ms. A flick across the handle is ~1, a deliberate slow drag stays under 0.2. */
const FLING_SPEED = 0.3;

const SheetDrag = createContext<GestureResponderHandlers>({});

/** The handlers that drag the sheet by a vertical move, for a strip inside it (e.g. the tab row)
 * that should drag as well. They never claim a tap, so its buttons keep working. */
export function useSheetDrag(): GestureResponderHandlers {
  return useContext(SheetDrag);
}

/** Space the handle takes above the content: Figma `Sheet` pt 16 px + the 8 px handle + gap 40 px. */
export const SHEET_HANDLE_HEIGHT = u(32);

/**
 * Figma `Sheet` (Handle=On) that rests at peek / half / full. `snap` is controlled: the sheet
 * reports the target through `onSnapChange`. `dragFromBody` says whether a drag over the scrollable
 * `children` moves the sheet or stays with them; children that want the drag opt in with
 * `useSheetDrag()`.
 * Figma Sheet: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=841-1057
 */
export function BottomSheet({
  snap,
  onSnapChange,
  containerHeight,
  config = DEFAULT_SNAP_CONFIG,
  handle = true,
  header,
  scrollOffset,
  dragFromBody = true,
  children,
}: {
  snap: Snap;
  onSnapChange: (snap: Snap) => void;
  containerHeight?: number;
  config?: SnapConfig;
  /** `Handle=Off`: no bar, the content starts 20 dp down, and the sheet can't be dragged or toggled. */
  handle?: boolean;
  header?: ReactNode;
  /** Vertical offset of the scrollable children, so a drag at their top moves the sheet instead. */
  scrollOffset?: { current: number };
  /** A drag that starts over the scrollable `children` moves the sheet. Off: they scroll, and only
   * the handle, the `header` and whatever takes `useSheetDrag()` move it. */
  dragFromBody?: boolean;
  children?: ReactNode;
}) {
  const window = useWindowDimensions();
  const height = containerHeight ?? window.height;
  const heights = useMemo(() => snapHeights(height, config), [height, config]);
  // translateY = how far the sheet is pushed below its full-height position.
  const offset = useRef(
    new Animated.Value(heights.full - heights[snap]),
  ).current;
  const dragStart = useRef(0);
  const current = useRef(heights.full - heights[snap]);
  const latest = useRef({
    heights,
    onSnapChange,
    onMovingChange,
    onVisibleChange,
    snap,
  });
  latest.current = {
    heights,
    onSnapChange,
    onMovingChange,
    onVisibleChange,
    snap,
  };

  // The value is read back synchronously: a drag that starts mid-spring must begin from where
  // the sheet is, not from where it was a frame ago.
  useEffect(() => {
    const id = offset.addListener(({ value }) => {
      current.current = value;
      latest.current.onVisibleChange?.(latest.current.heights.full - value);
    });
    return () => offset.removeListener(id);
  }, [offset]);

  useEffect(
    () => latest.current.onVisibleChange?.(heights.full - current.current),
    [heights],
  );

  const settle = useMemo(
    () => (target: number) =>
      // 1.x tweened 0.2s (`_TWEEN_DURATION`); the spring overshot and felt loose.
      Animated.timing(offset, {
        toValue: latest.current.heights.full - target,
        duration: 200,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start(),
    [offset],
  );

  // A new container size (first measure, rotation) places the sheet at once; a snap or a config
  // change animates it there.
  const placedFor = useRef(height);
  useEffect(() => {
    if (placedFor.current !== height) {
      placedFor.current = height;
      offset.setValue(heights.full - heights[snap]);
      // `setValue` stops a running spring, whose callback then does not report the end.
      latest.current.onMovingChange?.(false);
      return;
    }
    settle(heights[snap]);
  }, [snap, heights, height, settle, offset]);

  const [grab, area] = useMemo(() => {
    const visibleAfter = (dy: number) => {
      const { peek, full } = latest.current.heights;
      return Math.min(full, Math.max(peek, dragStart.current - dy));
    };
    const release = (vy: number, dy: number) => {
      const { heights: h, onSnapChange: change } = latest.current;
      const next = nearestSnap(visibleAfter(dy), vy, h);
      settle(h[next]);
      change(next);
    };
    const toggle = () => {
      const { snap: now, onSnapChange: change } = latest.current;
      change(now === 'full' ? 'half' : ORDER[ORDER.indexOf(now) + 1]);
    };
    // `grab` takes the touch the moment it lands (the handle, which has no buttons of its own to
    // protect); `area` waits for a vertical move, so what is inside it still gets its taps.
    const make = (onTouch: boolean) =>
      PanResponder.create({
        // Capture, not bubble: a drag over the body would otherwise become a scroll. Down moves the
        // sheet only with the list at its top; up only while the sheet is not already full.
        onMoveShouldSetPanResponderCapture: (_, g) => {
          if (Math.abs(g.dy) <= 6 || Math.abs(g.dy) < Math.abs(g.dx)) {
            return false;
          }
          const atTop = (scrollOffset?.current ?? 0) <= 0;
          const take = g.dy > 0 ? atTop : latest.current.snap !== 'full';
          console.log('[sheet] capture', latest.current.snap, g.dy, atTop, take);
          return take;
        },
        onPanResponderGrant: () => {
          offset.stopAnimation();
          dragStart.current = latest.current.heights.full - current.current;
          latest.current.onMovingChange?.(true);
        },
        onPanResponderMove: (_, g) => {
          offset.setValue(latest.current.heights.full - visibleAfter(g.dy));
        },
        onPanResponderRelease: (_, g) => {
          const { heights: h, onSnapChange: change, snap: from } = latest.current;
          // One snap per swipe, as in 1.x, but a short drag that was still moving fast counts: with
          // the distance alone the drawer only answered to a deliberate half-screen swipe.
          const flung = Math.abs(g.vy) > FLING_SPEED;
          const moved = Math.abs(g.dy) > u(DRAG_STEP_DP) || flung;
          const direction = Math.sign(g.dy) || Math.sign(g.vy);
          const step = moved ? (direction > 0 ? -1 : 1) : 0;
          const next = ORDER[ORDER.indexOf(from) + step] ?? from;
          settle(h[next]);
          change(next);
        },
      }),
    [offset, settle, scrollOffset],
  );

  const index = ORDER.indexOf(snap);
  const expanded = snap === 'full';
  const target = expanded ? 'half' : ORDER[index + 1];

  return (
    <Animated.View
      style={[
        styles.sheet,
        { height: heights.full, transform: [{ translateY: offset }] },
      ]}
      {...(dragFromBody ? drag.panHandlers : {})}
    >
      <View style={styles.clip}>
        <SheetGlow />
      </View>
      <View {...(dragFromBody ? {} : drag.panHandlers)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expanded ? 'Collapse sheet' : 'Expand sheet'}
          hitSlop={12}
          onPress={() => onSnapChange(target)}
          style={styles.handleArea}
        >
          <View style={styles.handle} />
        </Pressable>
        {header}
      </View>
      <SheetDrag.Provider
        value={handle && !(hideHandleWhenFull && expanded) ? area : NO_DRAG}
      >
        <View style={styles.body}>{children}</View>
      </SheetDrag.Provider>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: radius['2xl'],
    borderTopRightRadius: radius['2xl'],
    backgroundColor: colors.purple500,
    ...elevation.up,
  },
  clip: {
    ...StyleSheet.absoluteFill,
    borderTopLeftRadius: radius['2xl'],
    borderTopRightRadius: radius['2xl'],
    overflow: 'hidden',
  },
  handleArea: {
    alignItems: 'center',
    paddingTop: space.md,
    paddingBottom: space['40'],
  },
  handleOff: { height: space['40'] },
  handle: {
    width: u(100),
    height: u(4),
    borderRadius: radius.xs,
    backgroundColor: colors.white30,
  },
  handleHidden: { opacity: 0 },
  body: { flex: 1 },
});
