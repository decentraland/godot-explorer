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
  GestureResponderHandlers,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { SheetGlow } from './Sheet';
import { colors, elevation, radius } from './tokens';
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
  header,
  onMovingChange,
  onVisibleChange,
  scrollOffset,
  dragFromBody = true,
  children,
}: {
  snap: Snap;
  onSnapChange: (snap: Snap) => void;
  containerHeight?: number;
  config?: SnapConfig;
  header?: ReactNode;
  /** True from the moment a drag starts until the sheet has come to rest. */
  onMovingChange?: (moving: boolean) => void;
  /** dp of the sheet above the container's bottom, on every frame it moves and once at rest. */
  onVisibleChange?: (visible: number) => void;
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
    () => (target: number) => {
      const toValue = latest.current.heights.full - target;
      if (Math.abs(current.current - toValue) < 0.5) {
        latest.current.onMovingChange?.(false);
        return;
      }
      latest.current.onMovingChange?.(true);
      Animated.spring(offset, {
        toValue,
        useNativeDriver: false,
        bounciness: 0,
      }).start(({ finished }) => {
        if (finished) {
          latest.current.onMovingChange?.(false);
        }
      });
    },
    [offset],
  );

  useEffect(() => settle(heights[snap]), [snap, heights, settle]);

  const [drag] = useMemo(() => {
    const visibleAfter = (dy: number) => {
      const { peek, full } = latest.current.heights;
      return Math.min(full, Math.max(peek, dragStart.current - dy));
    };
    // Capture, not bubble: the whole sheet drags, as in 1.x (`DraggableBottomSheet._input`), so a
    // drag over the body is not taken by the scroll view under it. Down moves the sheet only with
    // that list at its top; up only while the sheet is not already full.
    return [
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) => {
          if (Math.abs(g.dy) <= 6 || Math.abs(g.dy) < Math.abs(g.dx)) {
            return false;
          }
          const atTop = (scrollOffset?.current ?? 0) <= 0;
          return g.dy > 0 ? atTop : latest.current.snap !== 'full';
        },
        // Once the sheet is being dragged nothing else (a scroll view) takes it.
        onPanResponderTerminationRequest: () => false,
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
        onPanResponderTerminate: () => settle(latest.current.heights[latest.current.snap]),
      }),
    ];
  }, [offset, settle, scrollOffset]);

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
      <SheetDrag.Provider value={drag.panHandlers}>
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
    paddingTop: u(8),
    paddingBottom: u(20),
  },
  handle: {
    width: u(100),
    height: u(4),
    borderRadius: radius.xs,
    backgroundColor: colors.white30,
  },
  body: { flex: 1 },
});
