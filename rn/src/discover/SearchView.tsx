import { SIDE } from './gutter';
import { useEffect, useMemo } from 'react';
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { AppText, colors, Icon, u, space } from '@dcl/ui-native';
import { t } from '../i18n';
import { DiscoverEvent, Place } from './api';
import { EventCard, PlaceCard } from './Cards';
import { DiscoverHeader } from './DiscoverHeader';
import { matchesQuery } from './format';
import { MessageState } from './MessageState';
import { Rail } from './Rail';
import type { SearchState } from './search';
import type { Suggestion } from './types';
import { useSearch } from './useSearch';

function Row({
  icon,
  text,
  onPress,
}: {
  icon: 'search' | 'clock';
  text: string;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.row}>
      <Icon name={icon} size={20} color={colors.snow} strokeWidth={2} />
      <AppText variant="Body/Large">{text}</AppText>
    </Pressable>
  );
}

const ready = <T,>(items: T[]) => ({
  status: 'ready' as const,
  items,
  hasMore: false,
});

/**
 * Search mode: field header, then recents / suggestions / skeleton / result rails / message by phase.
 * With the field empty and no history it is the header alone, and `onIdle` lets the screen keep
 * Discover showing (and mounted) under it.
 */
export function SearchView({
  initial,
  onBack,
  onPlace,
  onEvent,
  lastPlayed,
  onIdle,
  now,
}: {
  initial?: Partial<SearchState>;
  onBack: () => void;
  /** `position`: the card's slot in its result rail. */
  onPlace: (place: Place, position: number) => void;
  onEvent: (event: DiscoverEvent) => void;
  lastPlayed: Place[];
  onIdle?: (idle: boolean) => void;
  now: number;
}) {
  const { state, change, submit, clearHistory } = useSearch(initial);
  const { phase, query, results, history, suggestions } = state;
  const idle = phase === 'idle' && history.length === 0;
  useEffect(() => onIdle?.(idle), [idle, onIdle]);
  // By name, or by the start of its coordinates when the query is coordinates ("44," finds 44,-30).
  const played = useMemo(() => {
    const coords = /^-?\d+(,-?\d*)?$/.test(query.trim()) ? query.trim() : null;
    return lastPlayed.filter(place =>
      coords
        ? !place.world && place.location.startsWith(coords)
        : matchesQuery(place.title, query),
    );
  }, [lastPlayed, query]);

  const pick = (item: Suggestion) => {
    Keyboard.dismiss();
    submit(item.text);
  };
  const places = (title: string, list: Place[]) => (
    <Rail
      title={title}
      state={ready(list)}
      keyOf={place => place.id}
      renderItem={(place, i) => (
        <PlaceCard place={place} onPress={() => onPlace(place, i)} />
      )}
    />
  );

  const body = () => {
    switch (phase) {
      case 'idle':
        return history.length > 0 ? (
          <View>
            <View style={styles.recentHead}>
              <AppText variant="H3" style={styles.recentTitle}>
                {t('DISCOVER_RECENT_SEARCHES')}
              </AppText>
              <Pressable accessibilityRole="button" onPress={clearHistory}>
                <AppText variant="Caption1" style={styles.clean}>
                  {t('DISCOVER_CLEAN_ALL')}
                </AppText>
              </Pressable>
            </View>
            {history.map(text => (
              <Row
                key={text}
                icon="clock"
                text={text}
                onPress={() => pick({ kind: 'history', text })}
              />
            ))}
          </View>
        ) : null;
      case 'suggest':
        return (
          <View>
            {suggestions.map(item => (
              <Row
                key={`${item.kind}:${item.text}`}
                icon={item.kind === 'history' ? 'clock' : 'search'}
                text={item.text}
                onPress={() => pick(item)}
              />
            ))}
          </View>
        );
      case 'loading':
        return (
          <>
            {(
              [
                'DISCOVER_FEATURED',
                'DISCOVER_EVENTS',
                'DISCOVER_JUMP_BACK_IN',
              ] as const
            ).map(key => (
              <Rail
                key={key}
                title={t(key)}
                state={{ status: 'loading' }}
                skeleton={key === 'DISCOVER_EVENTS' ? 'event' : 'place'}
                keyOf={() => key}
                renderItem={() => null}
              />
            ))}
          </>
        );
      case 'results':
        return results ? (
          <>
            {places(t('DISCOVER_FEATURED'), results.featured)}
            <Rail
              title={t('DISCOVER_EVENTS')}
              state={ready(results.events)}
              keyOf={event => event.id}
              skeleton="event"
              renderItem={event => (
                <EventCard
                  event={event}
                  now={now}
                  onPress={() => onEvent(event)}
                />
              )}
            />
            {places(t('DISCOVER_JUMP_BACK_IN'), played)}
            {places(t('DISCOVER_POPULAR'), results.mostActive)}
            {places(t('DISCOVER_FAVORITES'), results.favorites)}
          </>
        ) : null;
      default:
        return null;
    }
  };

  return (
    <View style={idle ? null : styles.root}>
      <DiscoverHeader
        title={t('DISCOVER_SEARCH')}
        rails={phase === 'loading' || phase === 'results'}
        search={{
          value: query,
          onChangeText: change,
          onSubmit: submit,
          onClose: onBack,
          placeholder: t('DISCOVER_SEARCH'),
          autoFocus:
            initial?.phase === undefined ||
            initial.phase === 'idle' ||
            initial.phase === 'suggest',
        }}
      />
      {idle ? null : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          onTouchStart={Keyboard.dismiss}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scroll}
        >
          {body()}
        </ScrollView>
      )}
      {phase === 'empty' ? (
        <MessageState
          glyph="search"
          title={t('DISCOVER_NO_RESULT_FOUND')}
          body={t('DISCOVER_TRY_SEARCHING_WITH_DIFFERENT_KEYWORDS')}
        />
      ) : null}
      {phase === 'error' ? (
        <MessageState
          glyph="search"
          title={t('DISCOVER_SOMETHING_WENT_WRONG')}
          body={t('DISCOVER_WE_COULDN_T_LOAD_THE_RESULTS')}
          onRetry={() => submit(query)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { paddingBottom: space['2xl'], flexGrow: 1 },
  recentHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: space['2xl'] + u(SIDE),
    marginTop: space.sm,
    marginBottom: space['20'],
  },
  recentTitle: { color: colors.white70 },
  clean: { color: colors.periwinkle, textDecorationLine: 'underline' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginHorizontal: space['2xl'] + u(SIDE),
    height: u(60),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.lavenderLight,
  },
});
