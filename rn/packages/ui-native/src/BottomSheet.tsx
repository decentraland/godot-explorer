import {
  createContext,
  ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  GestureResponderHandlers,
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
  swipedSnap,
} from './sheetMath';
import { u } from './scale';

const ORDER: Snap[] = ['peek', 'half', 'full'];

// The Figma prototype's sheet moves: expanding eases in over 200 ms, collapsing over 300 ms, closing
// (down to `peek`) eases out. The sheet never springs.
const EASE_IN = Easing.bezier(0.42, 0, 1, 1);
const EASE_OUT = Easing.bezier(0, 0, 0.58, 1);
const TIMED = {
  expand: { duration: 200, easing: EASE_IN },
  collapse: { duration: 300, easing: EASE_IN },
  close: { duration: 300, easing: EASE_OUT },
} as const;

const NO_DRAG: GestureResponderHandlers = {};

/** Space the handle takes above the content: Figma `Sheet` pt 16 px + the 8 px handle + gap 40 px. */
export const SHEET_HANDLE_HEIGHT = u(32);
const SheetDrag = createContext(NO_DRAG);

/** The handlers that swipe the sheet by a vertical move, for a strip inside it (e.g. the tab row)
 * that should swipe as well. They never claim a tap, so its buttons keep working. */
export function useSheetDrag(): GestureResponderHandlers {
  return useContext(SheetDrag);
}

/** Moves the sheet from a swipe its content recognises itself (a pull down at the top of a scroll
 * view): `end` takes the dp the finger travelled, down positive. */
export type SheetPull = {
  end: (dy: number) => void;
};

const SheetPullContext = createContext<SheetPull | null>(null);

/** Null when the sheet cannot be swiped (`handle` off). */
export function useSheetPull(): SheetPull | null {
  return useContext(SheetPullContext);
}

/**
 * Figma `Sheet` (Handle=On) that rests at peek / half / full. It never follows the finger: a swipe
 * of `SWIPE_DP` or more on the handle + `header` area moves it one snap on release (a tap on the
 * handle toggles it), and every move runs the prototype's curves. `children` keep their own gestures
 * unless they opt in with `useSheetDrag` / `useSheetPull`.
 * `snap` is controlled: the sheet reports the target through `onSnapChange`.
 * Figma Sheet: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=841-1057
 */
export function BottomSheet({
  snap,
  onSnapChange,
  containerHeight,
  config = DEFAULT_SNAP_CONFIG,
  handle = true,
  header,
  onMovingChange,
  onVisibleChange,
  hideHandleWhenFull = false,
  edgeToEdgeWhenFull = false,
  contentAtTop,
  enter = false,
  footer,
  children,
}: {
  snap: Snap;
  onSnapChange: (snap: Snap) => void;
  containerHeight?: number;
  config?: SnapConfig;
  /** `Handle=Off`: no bar, the content starts 20 dp down, and the sheet can't be dragged or toggled. */
  handle?: boolean;
  header?: ReactNode;
  /** True from the moment the sheet starts moving to a snap until it has come to rest. */
  onMovingChange?: (moving: boolean) => void;
  /** dp of the sheet above the container's bottom, on every frame it moves and once at rest. */
  onVisibleChange?: (visible: number) => void;
  /** Keeps the drag strip but draws no handle at full height (the screen-sized variant has none). */
  hideHandleWhenFull?: boolean;
  edgeToEdgeWhenFull?: boolean;
  /** Enables panel dragging; at full height only a downward drag started at the top collapses it. */
  contentAtTop?: () => boolean;
  /** Mounts below the container and slides up to `snap`; with Reduce Motion on, it appears there. */
  enter?: boolean;
  /** Pinned to the container's bottom while the sheet is at `half` or above; lower, it goes down
   * with the sheet. Drawn over the end of `children`. */
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const window = useWindowDimensions();
  const height = containerHeight ?? window.height;
  const heights = useMemo(() => snapHeights(height, config), [height, config]);
  // translateY = how far the sheet is pushed below its full-height position.
  const start = heights.full - (enter ? 0 : heights[snap]);
  const offset = useRef(new Animated.Value(start)).current;
  const current = useRef(start);
  const startedAtTop = useRef(false);
  const latest = useRef({
    heights,
    onSnapChange,
    onMovingChange,
    onVisibleChange,
    snap,
    contentAtTop,
  });
  latest.current = {
    heights,
    onSnapChange,
    onMovingChange,
    onVisibleChange,
    snap,
    contentAtTop,
  };

  // The value is read back synchronously: a move that starts mid-move departs from where the sheet
  // is, not from where it was a frame ago.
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
      const way =
        toValue < current.current
          ? 'expand'
          : target === latest.current.heights.peek
          ? 'close'
          : 'collapse';
      Animated.timing(offset, {
        toValue,
        useNativeDriver: false,
        ...TIMED[way],
      }).start(({ finished }) => {
        if (finished) {
          latest.current.onMovingChange?.(false);
        }
      });
    },
    [offset],
  );

  // Held below until the Reduce Motion answer is in, so the entry is a slide or already in place,
  // never a slide cut short.
  const held = useRef(enter);

  // A new container size (first measure, rotation) places the sheet at once; a snap or a config
  // change animates it there.
  const placedFor = useRef(height);
  useEffect(() => {
    if (held.current) {
      placedFor.current = height;
      return;
    }
    if (placedFor.current !== height) {
      placedFor.current = height;
      offset.setValue(heights.full - heights[snap]);
      // `setValue` stops a running move, whose callback then does not report the end.
      latest.current.onMovingChange?.(false);
      return;
    }
    settle(heights[snap]);
  }, [snap, heights, height, settle, offset]);

  useEffect(() => {
    if (!enter) {
      return undefined;
    }
    let live = true;
    const arrive = (reduced: boolean) => {
      if (!live) {
        return;
      }
      held.current = false;
      const { heights: h, snap: now } = latest.current;
      if (reduced) {
        offset.setValue(h.full - h[now]);
      } else {
        settle(h[now]);
      }
    };
    AccessibilityInfo.isReduceMotionEnabled().then(arrive, () => arrive(false));
    return () => {
      live = false;
    };
  }, [enter, offset, settle]);

  const [grab, area, pull] = useMemo(() => {
    const release = (dy: number) => {
      const { onSnapChange: change, snap: now } = latest.current;
      const next = swipedSnap(now, dy);
      if (next !== now) {
        change(next);
      }
    };
    const toggle = () => {
      const { snap: now, onSnapChange: change } = latest.current;
      change(now === 'full' ? 'half' : ORDER[ORDER.indexOf(now) + 1]);
    };
    // `grab` takes the touch the moment it lands (the handle, which has no buttons of its own to
    // protect); `area` waits for a vertical move, so what is inside it still gets its taps.
    const make = (onTouch: boolean) =>
      PanResponder.create({
        onStartShouldSetPanResponderCapture: () => {
          if (!onTouch) {
            startedAtTop.current = latest.current.contentAtTop?.() ?? false;
          }
          return onTouch;
        },
        onMoveShouldSetPanResponderCapture: (_, g) =>
          !onTouch &&
          !!latest.current.contentAtTop &&
          Math.abs(g.dy) > 4 &&
          Math.abs(g.dy) > Math.abs(g.dx) &&
          (latest.current.snap !== 'full' ||
            (startedAtTop.current && g.dy > 0)),
        onMoveShouldSetPanResponder: (_, g) =>
          !latest.current.contentAtTop &&
          Math.abs(g.dy) > 4 &&
          Math.abs(g.dy) > Math.abs(g.dx),
        // Once the sheet is being swiped nothing else (a scroll view) takes it.
        onPanResponderTerminationRequest: () => false,
        onPanResponderRelease: (_, g) => {
          if (onTouch && Math.abs(g.dx) < 6 && Math.abs(g.dy) < 6) {
            toggle();
            return;
          }
          release(g.dy);
        },
        onPanResponderTerminate: (_, g) => release(g.dy),
      });
    const controls: SheetPull = { end: release };
    return [make(true).panHandlers, make(false).panHandlers, controls];
  }, []);

  const lowest = heights.full - heights.half;
  const pinned = useMemo(
    () =>
      lowest > 0
        ? offset.interpolate({
            inputRange: [0, lowest],
            outputRange: [0, -lowest],
            extrapolate: 'clamp',
          })
        : 0,
    [offset, lowest],
  );

  const index = ORDER.indexOf(snap);
  const expanded = snap === 'full';
  const flat = expanded && edgeToEdgeWhenFull;
  const target = expanded ? 'half' : ORDER[index + 1];
  const hidden = hideHandleWhenFull && expanded;

  return (
    <Animated.View
      style={[
        styles.sheet,
        flat && styles.flat,
        { height: heights.full, transform: [{ translateY: offset }] },
      ]}
    >
      {!flat && (
        <View style={styles.clip}>
          <SheetGlow />
        </View>
      )}
      <View
        {...(handle && !flat && !(hideHandleWhenFull && expanded)
          ? hidden
            ? area
            : grab
          : undefined)}
      >
        {flat ? (
          <View style={styles.fullInset} />
        ) : handle ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={expanded ? 'Collapse sheet' : 'Expand sheet'}
            hitSlop={12}
            onPress={() => onSnapChange(target)}
            style={styles.handleArea}
          >
            <View
              style={[
                styles.handle,
                hideHandleWhenFull && expanded && styles.handleHidden,
              ]}
            />
          </Pressable>
        ) : (
          <View style={styles.handleOff} />
        )}
        {header}
      </View>
      <SheetDrag.Provider
        value={handle && !(hideHandleWhenFull && expanded) ? area : NO_DRAG}
      >
        <SheetPullContext.Provider value={handle ? pull : null}>
          <View style={styles.body} {...(contentAtTop ? area : undefined)}>
            {children}
          </View>
          {footer ? (
            <Animated.View
              style={[styles.footer, { transform: [{ translateY: pinned }] }]}
            >
              {footer}
            </Animated.View>
          ) : null}
        </SheetPullContext.Provider>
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
  flat: { borderTopLeftRadius: 0, borderTopRightRadius: 0 },
  fullInset: { height: SHEET_HANDLE_HEIGHT },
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
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
