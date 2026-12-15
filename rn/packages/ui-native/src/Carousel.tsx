import { ReactNode, useEffect, useRef } from 'react';
import { Animated, ScrollView, StyleSheet, View } from 'react-native';
import { colors, space } from './tokens';
import { u } from './scale';

export function indexFromOffset(
  offset: number,
  itemWidth: number,
  gap: number,
  count: number,
): number {
  const index = Math.round(offset / (itemWidth + gap));
  return Math.min(count - 1, Math.max(0, index));
}

/** `round` keeps every dot the same size and only recolours the active one; `dark` draws the
 * inactive dots Black 40%, for the brand background. */
export function PageDots({
  count,
  index,
  round = false,
  dark = false,
}: {
  count: number;
  index: number;
  round?: boolean;
  dark?: boolean;
}) {
  return (
    <View
      style={styles.dots}
      accessibilityLabel={`Page ${index + 1} of ${count}`}
    >
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          accessibilityState={{ selected: i === index }}
          style={[
            styles.dot,
            dark && styles.dotDark,
            i === index && (round ? styles.dotRound : styles.dotActive),
          ]}
        />
      ))}
    </View>
  );
}

/** Horizontal carousel that settles on one item at a time. `renderItem` gets the item's `position`
 * relative to the settled one, following the scroll: 0 centred, -1 one slot to the left, 1 to the right. */
export function SnapCarousel<T>({
  data,
  itemWidth,
  gap = space.lg,
  keyOf,
  renderItem,
  onIndexChange,
  onScrollIndex,
  inset = 0,
  initialIndex = 0,
  sideScale,
  loop = false,
  autoPlayMs,
  resetKey,
}: {
  data: T[];
  itemWidth: number;
  /** Space between items, a `space` token. */
  gap?: number;
  keyOf: (item: T) => string;
  renderItem: (
    item: T,
    index: number,
    position: Animated.AnimatedInterpolation<number>,
  ) => ReactNode;
  /** The settled item, once the scroll comes to rest. */
  onIndexChange?: (index: number) => void;
  /** The item nearest the scroll, as it moves: for a light indicator (the dots) that must not wait
   * for the rest. Keep its handler cheap, it runs during the gesture. */
  onScrollIndex?: (index: number) => void;
  /** Leading/trailing padding (a `space` token) so the first item can align with the page gutter. */
  inset?: number;
  initialIndex?: number;
  /** Scale of the items beside the settled one, eased as the carousel scrolls; they shrink
   * towards it, so the gap to it stays. */
  sideScale?: number;
  /** Circular: the last item is followed by the first and the first preceded by the last. */
  loop?: boolean;
  /** Advances one item every this many ms (needs `loop`); touching or dragging holds it for one period. */
  autoPlayMs?: number;
  /** When it changes the carousel goes back to `initialIndex`. */
  resetKey?: number;
}) {
  const width = u(itemWidth);
  const spacing = gap;
  const step = width + spacing;
  const count = data.length;
  const looped = loop && count > 1;
  // Three copies, resting on the middle one: the copies are identical, so recentring is invisible.
  const items = looped ? [...data, ...data, ...data] : data;
  const start = ((looped ? count : 0) + initialIndex) * step;
  const scrollX = useRef(new Animated.Value(start)).current;
  const scroller = useRef<ScrollView>(null);
  const lastX = useRef(start);
  const liveIndex = useRef(initialIndex);
  const holdUntil = useRef(0);
  const placed = useRef(false);
  const shrink = ((1 - (sideScale ?? 1)) * width) / 2;

  const logicalIndex = (x: number) =>
    looped
      ? ((Math.round(x / step) % count) + count) % count
      : indexFromOffset(x, width, spacing, count);
  const follow = (index: number) => {
    if (index !== liveIndex.current) {
      liveIndex.current = index;
      onScrollIndex?.(index);
    }
  };

  const settle = (x: number) => {
    const index = logicalIndex(x);
    if (looped) {
      const raw = Math.round(x / step);
      if (raw < count || raw >= 2 * count) {
        scroller.current?.scrollTo({
          x: (count + index) * step,
          animated: false,
        });
      }
    }
    follow(index);
    onIndexChange?.(index);
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;

  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    scroller.current?.scrollTo({ x: start, animated: false });
    lastX.current = start;
    holdUntil.current = Date.now() + (autoPlayMs ?? 0);
    settleRef.current(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  useEffect(() => {
    if (!looped || !autoPlayMs) {
      return;
    }
    holdUntil.current = Date.now() + autoPlayMs;
    let landing: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      if (Date.now() < holdUntil.current) {
        return;
      }
      holdUntil.current = Date.now() + autoPlayMs;
      const next = (Math.round(lastX.current / step) + 1) * step;
      scroller.current?.scrollTo({ x: next, animated: true });
      landing = setTimeout(() => settleRef.current(next), 500);
    }, 250);
    return () => {
      clearInterval(timer);
      if (landing) {
        clearTimeout(landing);
      }
    };
  }, [looped, autoPlayMs, step]);

  return (
    <Animated.ScrollView
      ref={scroller}
      horizontal
      scrollEventThrottle={16}
      onScroll={Animated.event(
        [{ nativeEvent: { contentOffset: { x: scrollX } } }],
        {
          useNativeDriver: true,
          listener: (e: { nativeEvent: { contentOffset: { x: number } } }) => {
            const x = e.nativeEvent.contentOffset.x;
            lastX.current = x;
            follow(logicalIndex(x));
          },
        },
      )}
      onContentSizeChange={() => {
        // `contentOffset` is not honoured everywhere: rest on the middle copy once there is content.
        if (looped && !placed.current) {
          placed.current = true;
          scroller.current?.scrollTo({ x: start, animated: false });
        }
      }}
      onScrollBeginDrag={() => {
        holdUntil.current = Infinity;
      }}
      onScrollEndDrag={() => {
        holdUntil.current = Date.now() + (autoPlayMs ?? 0);
      }}
      showsHorizontalScrollIndicator={false}
      snapToInterval={step}
      decelerationRate="fast"
      contentOffset={{ x: start, y: 0 }}
      contentContainerStyle={{ paddingHorizontal: inset, gap: spacing }}
      onMomentumScrollEnd={e => {
        holdUntil.current = Date.now() + (autoPlayMs ?? 0);
        settle(e.nativeEvent.contentOffset.x);
      }}
    >
      {items.map((item, i) => (
        <Animated.View
          key={looped ? `${keyOf(item)}:${Math.floor(i / count)}` : keyOf(item)}
          style={[
            { width },
            sideScale !== undefined && {
              transform: [
                {
                  translateX: scrollX.interpolate({
                    inputRange: [(i - 1) * step, i * step, (i + 1) * step],
                    outputRange: [-shrink, 0, shrink],
                    extrapolate: 'clamp',
                  }),
                },
                {
                  scale: scrollX.interpolate({
                    inputRange: [(i - 1) * step, i * step, (i + 1) * step],
                    outputRange: [sideScale, 1, sideScale],
                    extrapolate: 'clamp',
                  }),
                },
              ],
            },
          ]}
        >
          {renderItem(
            item,
            looped ? i % count : i,
            scrollX.interpolate({
              inputRange: [(i - 1) * step, i * step, (i + 1) * step],
              outputRange: [1, 0, -1],
              extrapolate: 'clamp',
            }),
          )}
        </Animated.View>
      ))}
    </Animated.ScrollView>
  );
}

const styles = StyleSheet.create({
  dots: { flexDirection: 'row', justifyContent: 'center', gap: space.sm },
  dot: {
    width: u(6),
    height: u(6),
    borderRadius: u(3),
    backgroundColor: colors.white30,
  },
  dotDark: { backgroundColor: colors.black40 },
  dotRound: { backgroundColor: colors.lavenderLight },
  dotActive: { width: u(16), backgroundColor: colors.snow },
});
