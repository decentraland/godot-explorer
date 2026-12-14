import { ReactNode, useEffect, useMemo, useRef } from 'react';
import {
  FlatList,
  StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import {
  AppText,
  colors,
  DiscoverCardSkeleton,
  space,
  u,
} from '@dcl/ui-native';
import { LoadMoreCard } from './MoreCards';
import type { RailState } from './rails';

// The next-page card is a cell, not a ListFooterComponent: the list passes that on as a
// native-view prop, which the screen tests cannot serialize.
const MORE: object = {};

/**
 * The horizontal list every Discover rail shares: skeletons while loading, hidden when it has nothing
 * (or failed), a trailing skeleton card while the next page loads, and a window that mounts only the
 * cards near the screen. It draws its own title; the caller decides what is inside: the cards, where
 * the items come from and in what order.
 */
export function Carousel<T>({
  state,
  title,
  count = false,
  titleVariant = 'H3',
  keyOf,
  renderItem,
  skeleton = 'place',
  loadingMore = false,
  onEnd,
  gap = space.xl,
  reset,
  inset = { start: 0, end: 0 },
  style,
}: {
  state: RailState<T>;
  title: string;
  /** Shows the number of items after the title once they are loaded. */
  count?: boolean;
  /** The Figma text style of the title: the portrait Discover draws it larger than the HUD menu. */
  titleVariant?: 'H3' | 'H4';
  keyOf: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  skeleton?: 'place' | 'event' | 'compact' | 'friend';
  loadingMore?: boolean;
  onEnd?: () => void;
  /** Space between cards, a `space` token, when the rail's own differs from the 16 of place rails. */
  gap?: number;
  /** When it changes the rail goes back to its first card. */
  reset?: number;
  /** The padding at the start and the end of the title and the row, in dp. */
  inset?: { start: number; end: number };
  /** The section around the title and the row. */
  style?: StyleProp<ViewStyle>;
}) {
  const scroller = useRef<FlatList<T | object>>(null);
  const { width } = useWindowDimensions();
  // Between cards, not `gap` on the list: that would also space the virtualization spacers.
  const Separator = useMemo(
    () =>
      // eslint-disable-next-line react/no-unstable-nested-components -- one per gap, not per render
      function RailGap() {
        return <View style={{ width: gap }} />;
      },
    [gap],
  );
  const contentStyle = useMemo(
    () => ({ paddingLeft: inset.start, paddingRight: inset.end }),
    [inset.start, inset.end],
  );
  const header = (items?: number) => (
    <AppText
      variant={titleVariant}
      style={[
        styles.title,
        { paddingLeft: inset.start, paddingRight: inset.end },
      ]}
    >
      {title}
      {count && items !== undefined ? (
        <AppText variant={titleVariant} style={styles.count}>
          {` ${items}`}
        </AppText>
      ) : null}
    </AppText>
  );
  useEffect(() => {
    scroller.current?.scrollToOffset({ offset: 0, animated: false });
  }, [reset]);
  if (
    state.status === 'error' ||
    (state.status === 'ready' && state.items.length === 0)
  ) {
    return null;
  }
  const type = skeleton === 'compact' ? 'backIn' : skeleton;
  if (state.status === 'loading') {
    return (
      <View style={style}>
        {header()}
        <View style={[contentStyle, styles.skeletons, { gap }]}>
          <DiscoverCardSkeleton type={type} />
          <DiscoverCardSkeleton type={type} />
        </View>
      </View>
    );
  }
  const cells: (T | object)[] =
    loadingMore || state.hasMore ? [...state.items, MORE] : state.items;
  return (
    <View style={style}>
      {header(state.items.length)}
      <FlatList<T | object>
        ref={scroller}
        horizontal
        data={cells}
        keyExtractor={(cell, index) =>
          cell === MORE ? '$more' : keyOf(cell as T, index)
        }
        renderItem={({ item, index }) =>
          item === MORE ? (
            <LoadMoreCard type={type} />
          ) : (
            <View>{renderItem(item as T, index)}</View>
          )
        }
        // The window bounds what mounts: the cards on screen first, then about one screen ahead,
        // kept attached so their images load before they scroll in.
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={3}
        removeClippedSubviews={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={contentStyle}
        ItemSeparatorComponent={Separator}
        // The rails span the window: the next page loads within 60 of the end.
        onEndReachedThreshold={u(60) / width}
        onEndReached={onEnd}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.pearl,
    lineHeight: u(20),
    marginBottom: space['20'],
  },
  count: { color: colors.lavenderLight },
  skeletons: { flexDirection: 'row' },
});
