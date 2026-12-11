import { SIDE } from './gutter';
import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { u, space } from '@dcl/ui-native';
import { t } from '../i18n';
import { categoryTitle } from './catalog';
import { Place } from './api';
import { useApi } from './ApiContext';
import { PlaceCard } from './Cards';
import { DiscoverHeader } from './DiscoverHeader';
import { MessageState } from './MessageState';
import { PlaceSkeleton } from './MoreCards';
import { useRail } from './rails';
import { SEARCH_DEBOUNCE_MS } from './search';
import type { Category } from './types';
import { UNTRACKED } from './metrics';
import { useOpeners } from './useOpeners';

// Between rows, not `gap` on the list: that would also space the virtualization spacers.
function RowGap() {
  return <View style={styles.rowGap} />;
}

/** Two-column grid of a category's places with infinite scroll and an inline search. */
export function CategoryScreen({
  category,
  onBack,
  startSearching = false,
}: {
  category: Category;
  onBack: () => void;
  startSearching?: boolean;
}) {
  const api = useApi();
  const open = useOpeners();
  const [searching, setSearching] = useState(startSearching);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const { state, loadMore, loadingMore, reload } = useRail(
    offset => api.categoryPlaces(category.id, offset, query || undefined),
    [api, category.id, query],
  );

  const closeSearch = () => {
    setSearching(false);
    setText('');
    setQuery('');
  };

  return (
    <View style={styles.root}>
      <DiscoverHeader
        title={categoryTitle(category)}
        onBack={onBack}
        onSearch={() => setSearching(true)}
        search={
          searching
            ? {
                value: text,
                onChangeText: setText,
                onClose: closeSearch,
                placeholder: t('DISCOVER_SEARCH'),
                autoFocus: !startSearching,
              }
            : undefined
        }
      />
      {state.status === 'error' ? (
        <MessageState
          glyph="search"
          title={t('DISCOVER_SOMETHING_WENT_WRONG')}
          body={t('DISCOVER_WE_COULDN_T_LOAD_THE_RESULTS')}
          onRetry={reload}
        />
      ) : state.status === 'ready' && state.items.length === 0 ? (
        <MessageState
          glyph="search"
          title={t('DISCOVER_NO_RESULT_FOUND')}
          body={t('DISCOVER_TRY_SEARCHING_WITH_DIFFERENT_KEYWORDS')}
        />
      ) : (
        <FlatList<Place | null>
          data={
            state.status === 'ready'
              ? [
                  ...state.items,
                  ...(loadingMore || state.hasMore ? [null, null] : []),
                ]
              : Array.from({ length: 6 }, () => null)
          }
          numColumns={2}
          keyExtractor={(item, i) => `${item?.id ?? 'skeleton'}:${i}`}
          columnWrapperStyle={styles.columns}
          contentContainerStyle={styles.grid}
          keyboardShouldPersistTaps="handled"
          // About one screen ahead stays mounted and attached, so its images load before it scrolls in.
          windowSize={3}
          maxToRenderPerBatch={4}
          removeClippedSubviews={false}
          ItemSeparatorComponent={RowGap}
          showsVerticalScrollIndicator={false}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          renderItem={({ item }) =>
            item ? (
              <PlaceCard
                place={item}
                onPress={() => open.place(item, UNTRACKED)}
              />
            ) : (
              <PlaceSkeleton />
            )
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  grid: {
    paddingHorizontal: space['2xl'] + u(SIDE),
    paddingTop: u(12.5),
    paddingBottom: space['2xl'],
  },
  rowGap: { height: space.xl },
  columns: { gap: u(18) },
});
