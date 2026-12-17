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

const NO_DRAG: GestureResponderHandlers = {};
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
 * Figma `Sheet` (Handle=On) that rests at peek / half / full. Only the handle + `header` area
 * drags, so scrollable `children` keep their own gestures. `snap` is
 * controlled: the sheet reports the target through `onSnapChange`.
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
  edgeToEdgeWhenFull?: boolean;
  /** Enables panel dragging; at full height only a downward drag started at the top collapses it. */
  contentAtTop?: () => boolean;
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
  const startedAtTop = useRef(false);
  const current = useRef(heights.full - heights[snap]);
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
          if (!onTouch)
            startedAtTop.current = latest.current.contentAtTop?.() ?? false;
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
          if (onTouch && Math.abs(g.dx) < 6 && Math.abs(g.dy) < 6) {
            toggle();
            return;
          }
          release(g.vy, g.dy);
        },
        onPanResponderTerminate: (_, g) => release(0, g.dy),
      });
    return [make(true).panHandlers, make(false).panHandlers];
  }, [offset, settle]);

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
          ? grab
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
        <View style={styles.body} {...(contentAtTop ? area : undefined)}>
          {children}
        </View>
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
