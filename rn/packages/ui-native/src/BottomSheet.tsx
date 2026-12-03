import { ReactNode, useEffect, useMemo, useRef } from 'react';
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
import { colors, elevation, radius } from './tokens';
import {
  DEFAULT_SNAP_CONFIG,
  Snap,
  SnapConfig,
  snapHeights,
} from './sheetMath';
import { u } from './scale';

const ORDER: Snap[] = ['peek', 'half', 'full'];

/** Space the handle takes above the content: Figma `Sheet` pt 16 px + the 8 px handle + gap 40 px. */
export const SHEET_HANDLE_HEIGHT = u(32);

/**
 * Figma `Sheet` (Handle=On) that rests at peek / half / full. The handle, the `header` and the body
 * all drag (as in 1.x); the body claims a drag only when its list cannot scroll that way, so
 * scrollable `children` keep their own gestures. `snap` is controlled: the sheet reports the target
 * through `onSnapChange`.
 * Figma Sheet: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=841-1057
 */
export function BottomSheet({
  snap,
  onSnapChange,
  containerHeight,
  config = DEFAULT_SNAP_CONFIG,
  header,
  scrollOffset,
  children,
}: {
  snap: Snap;
  onSnapChange: (snap: Snap) => void;
  containerHeight?: number;
  config?: SnapConfig;
  header?: ReactNode;
  /** Vertical offset of the scrollable children, so a drag at their top moves the sheet instead. */
  scrollOffset?: { current: number };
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
  const latest = useRef({ heights, onSnapChange, snap });
  latest.current = { heights, onSnapChange, snap };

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

  useEffect(() => settle(heights[snap]), [snap, heights, settle]);

  const responder = useMemo(
    () =>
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
          offset.stopAnimation(value => {
            dragStart.current = latest.current.heights.full - value;
          });
        },
        onPanResponderMove: (_, g) => {
          const { peek, full } = latest.current.heights;
          const visible = Math.min(
            full,
            Math.max(peek, dragStart.current - g.dy),
          );
          offset.setValue(full - visible);
        },
        onPanResponderRelease: (_, g) => {
          const { heights: h, onSnapChange: change, snap: from } = latest.current;
          console.log('[sheet] release', from, g.dy, (scrollOffset?.current ?? 0));
          // 1.x moved exactly one snap per swipe (`_DRAG_THRESHOLD` 50): a drag past the threshold
          // steps in its direction instead of landing on whatever snap is nearest.
          const step = Math.abs(g.dy) > u(50) ? (g.dy > 0 ? -1 : 1) : 0;
          const next =
            ORDER[ORDER.indexOf(from) + step] ?? from;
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
      {...responder.panHandlers}
    >
      <View style={styles.clip}>
        <SheetGlow />
      </View>
      <View>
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
      <View style={styles.body}>{children}</View>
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
