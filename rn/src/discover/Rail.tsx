import { SIDE } from './gutter';
import { ReactNode, useEffect, useMemo, useRef } from 'react';
import { FlatList, StyleSheet, useWindowDimensions, View } from 'react-native';
import { AppText, colors, u, space } from '@dcl/ui-native';
import { DiscoverCardSkeleton } from '@dcl/ui-native';
import { LoadMoreCard } from './MoreCards';
import type { RailState } from './rails';

// The next-page card is a cell, not a ListFooterComponent: the list passes that on as a
// native-view prop, which the screen tests cannot serialize.
const MORE: object = {};

export function SectionTitle({
  title,
  count,
}: {
  title: string;
  count?: number;
}) {
  return (
    <AppText variant="H3" style={styles.title}>
      {title}
      {count !== undefined ? (
        <AppText variant="H3" style={styles.count}>
          {` ${count}`}
        </AppText>
      ) : null}
    </AppText>
  );
}

/**
 * Titled horizontal rail that loads on its own: skeletons while loading, hidden when it has nothing
 * (or failed), a trailing skeleton card while the next page loads.
 */
export function Rail<T>({
  title,
  count,
  state,
  keyOf,
  renderItem,
  skeleton = 'place',
  loadingMore = false,
  onEnd,
  gap = space.xl,
  reset,
}: {
  title: string;
  count?: boolean;
  state: RailState<T>;
  keyOf: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  skeleton?: 'place' | 'event' | 'compact' | 'friend';
  loadingMore?: boolean;
  onEnd?: () => void;
  /** Space between cards, a `space` token, when the rail's own differs from the 16 of place rails. */
  gap?: number;
  /** When it changes the rail goes back to its first card. */
  reset?: number;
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
      <View style={styles.section}>
        <SectionTitle title={title} />
        <View style={[styles.rail, styles.skeletons, { gap }]}>
          <DiscoverCardSkeleton type={type} />
          <DiscoverCardSkeleton type={type} />
        </View>
      </View>
    );
  }
  const cells: (T | object)[] =
    loadingMore || state.hasMore ? [...state.items, MORE] : state.items;
  return (
    <View style={styles.section}>
      <SectionTitle
        title={title}
        count={count ? state.items.length : undefined}
      />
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
        contentContainerStyle={styles.rail}
        ItemSeparatorComponent={Separator}
        // The rails span the window: the next page loads within 60 of the end.
        onEndReachedThreshold={u(60) / width}
        onEndReached={onEnd}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space['40'] },
  title: {
    color: colors.pearl,
    lineHeight: u(20),
    paddingHorizontal: space['2xl'] + u(SIDE),
    marginBottom: space['20'],
  },
  count: { color: colors.lavenderLight },
  rail: { paddingHorizontal: space['2xl'] + u(SIDE) },
  skeletons: { flexDirection: 'row' },
});
