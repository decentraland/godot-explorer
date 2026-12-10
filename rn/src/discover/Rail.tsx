import { SIDE } from './gutter';
import { ReactNode, useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { AppText, colors, u, space } from '@dcl/ui-native';
import { DiscoverCardSkeleton } from '@dcl/ui-native';
import { LoadMoreCard } from './MoreCards';
import type { RailState } from './rails';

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
  gap,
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
  const scroller = useRef<ScrollView>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ x: 0, animated: false });
  }, [reset]);
  if (
    state.status === 'error' ||
    (state.status === 'ready' && state.items.length === 0)
  ) {
    return null;
  }
  const loading = state.status === 'loading';
  const type = skeleton === 'compact' ? 'backIn' : skeleton;
  return (
    <View style={styles.section}>
      <SectionTitle
        title={title}
        count={
          count && state.status === 'ready' ? state.items.length : undefined
        }
      />
      <ScrollView
        ref={scroller}
        horizontal
        // Off-screen cards leave the render tree; kept, their images overflow the GPU cache every frame.
        removeClippedSubviews
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.rail, gap !== undefined && { gap }]}
        scrollEventThrottle={64}
        onScroll={e => {
          const { contentOffset, contentSize, layoutMeasurement } =
            e.nativeEvent;
          if (
            contentOffset.x + layoutMeasurement.width >
            contentSize.width - u(60)
          ) {
            onEnd?.();
          }
        }}
      >
        {loading ? (
          <>
            <DiscoverCardSkeleton type={type} />
            <DiscoverCardSkeleton type={type} />
          </>
        ) : (
          <>
            {state.items.map((item, i) => (
              <View key={keyOf(item, i)}>{renderItem(item, i)}</View>
            ))}
            {loadingMore || state.hasMore ? <LoadMoreCard type={type} /> : null}
          </>
        )}
      </ScrollView>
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
  rail: { paddingHorizontal: space['2xl'] + u(SIDE), gap: space.xl },
});
