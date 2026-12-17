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
  nearestSnap,
  Snap,
  SnapConfig,
  snapHeights,
  swipedSnap,
} from './sheetMath';
import { u } from './scale';

const ORDER: Snap[] = ['peek', 'half', 'full'];

const REST_DP = 0.5;

const NO_DRAG: GestureResponderHandlers = {};
const SheetDrag = createContext(NO_DRAG);

/** The handlers that drag the sheet by a vertical move, for a strip inside it (e.g. the tab row)
 * that should drag as well. They never claim a tap, so its buttons keep working. */
export function useSheetDrag(): GestureResponderHandlers {
  return useContext(SheetDrag);
}

/** Moves the sheet from a gesture its content recognises itself (a pull down at the top of a
 * scroll view). `dy` is dp since `begin`, down positive; `vy` is dp/ms. */
export type SheetPull = {
  begin: () => void;
  move: (dy: number) => void;
  end: (vy: number, dy: number) => void;
};

const SheetPullContext = createContext<SheetPull | null>(null);

/** Null when the sheet cannot be dragged (`handle` off). */
export function useSheetPull(): SheetPull | null {
  return useContext(SheetPullContext);
}

/**
 * Figma `Sheet` (Handle=On) that rests at peek / half / full. The handle + `header` area drags;
 * `children` keep their own gestures unless they opt in with `useSheetDrag` / `useSheetPull`.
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
  enter = false,
  follow = true,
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
  /** True from the moment a drag starts until the sheet has come to rest. */
  onMovingChange?: (moving: boolean) => void;
  /** dp of the sheet above the container's bottom, on every frame it moves and once at rest. */
  onVisibleChange?: (visible: number) => void;
  /** Keeps the drag strip but draws no handle at full height (the screen-sized variant has none). */
  hideHandleWhenFull?: boolean;
  /** Mounts below the container and slides up to `snap`; with Reduce Motion on, it appears there. */
  enter?: boolean;
  /** Off, the sheet stays put while a finger is down; a swipe up or down of `SWIPE_DP` moves it one
   * snap on release, as 1.x did, and a shorter one does nothing. */
  follow?: boolean;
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
  const dragStart = useRef(0);
  const current = useRef(start);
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
        // Rest within half a dp and land on the target: the spring's tail otherwise creeps a
        // fraction of a pixel per frame and the 1/3 dp rim under it flickers between 1 and 2 px.
        restDisplacementThreshold: REST_DP,
        restSpeedThreshold: REST_DP,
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
      // `setValue` stops a running spring, whose callback then does not report the end.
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
    const visibleAfter = (dy: number) => {
      const { peek, full } = latest.current.heights;
      return Math.min(full, Math.max(peek, dragStart.current - dy));
    };
    const begin = () => {
      if (!follow) {
        return;
      }
      offset.stopAnimation();
      dragStart.current = latest.current.heights.full - current.current;
      latest.current.onMovingChange?.(true);
    };
    const move = (dy: number) => {
      if (follow) {
        offset.setValue(latest.current.heights.full - visibleAfter(dy));
      }
    };
    const release = (vy: number, dy: number) => {
      const { heights: h, onSnapChange: change, snap: now } = latest.current;
      if (!follow) {
        const next = swipedSnap(now, dy);
        if (next !== now) {
          settle(h[next]);
          change(next);
        }
        return;
      }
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
        onStartShouldSetPanResponderCapture: () => onTouch,
        onMoveShouldSetPanResponder: (_, g) =>
          Math.abs(g.dy) > 4 && Math.abs(g.dy) > Math.abs(g.dx),
        // Once the sheet is being dragged nothing else (a scroll view) takes it.
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: begin,
        onPanResponderMove: (_, g) => move(g.dy),
        onPanResponderRelease: (_, g) => {
          if (onTouch && Math.abs(g.dx) < 6 && Math.abs(g.dy) < 6) {
            toggle();
            return;
          }
          release(g.vy, g.dy);
        },
        onPanResponderTerminate: (_, g) => release(0, g.dy),
      });
    const controls: SheetPull = { begin, move, end: release };
    return [make(true).panHandlers, make(false).panHandlers, controls];
  }, [offset, settle, follow]);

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
  const target = expanded ? 'half' : ORDER[index + 1];
  const hidden = hideHandleWhenFull && expanded;

  return (
    <Animated.View
      style={[
        styles.sheet,
        { height: heights.full, transform: [{ translateY: offset }] },
      ]}
    >
      <View style={styles.clip}>
        <SheetGlow />
      </View>
      <View {...(handle ? (hidden ? area : grab) : undefined)}>
        {handle ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={expanded ? 'Collapse sheet' : 'Expand sheet'}
            hitSlop={12}
            onPress={() => onSnapChange(target)}
            style={styles.handleArea}
          >
            <View style={[styles.handle, hidden && styles.handleHidden]} />
          </Pressable>
        ) : (
          <View style={styles.handleOff} />
        )}
        {header}
      </View>
      <SheetDrag.Provider value={handle ? area : NO_DRAG}>
        <SheetPullContext.Provider value={handle ? pull : null}>
          <View style={styles.body}>{children}</View>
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
