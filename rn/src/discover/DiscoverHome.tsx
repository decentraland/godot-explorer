import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { t } from '../i18n';
import { useApi } from './ApiContext';
import { Banner, Category } from './types';
import { Place } from './api';
import { EventCard, PlaceCard } from './Cards';
import { CategoryChips } from './CategoryChips';
import { FeatureBanners } from './FeatureBanners';
import { CompactRow } from './MoreCards';
import { Rail } from './Rail';
import { CarouselKey, UNTRACKED, useDiscoverSnapshot } from './metrics';
import { isOffline, RailState, useRail } from './rails';
import { useSeasonalSkin } from './seasonalSkin';
import { onFavoritesChanged } from './sheetHooks';
import { FriendCard, Notification, space, u } from '@dcl/ui-native';
import {
  discoverShownIn,
  startAddEmail,
  useNeedsEmail,
} from '../addEmail/store';
import { StreakWidget } from '../streak/StreakWidget';
import { useOpeners } from './useOpeners';
import { SIDE } from './gutter';

export type HomeLoad = { offline: boolean; reload: () => void };

const single =
  <T,>(load: () => Promise<T[]>) =>
  async () => ({
    items: await load(),
    hasMore: false,
  });

/** The Discover rails, each loading on its own; reports when every primary rail failed. */
export function DiscoverHome({
  played,
  now,
  onJump,
  onCategory,
  onOffline,
  bannerIndex,
  visit = 0,
  startScrolled = false,
  backdrop = false,
}: {
  played: Place[];
  now: number;
  onJump: (place: Place) => void;
  onCategory: (category: Category) => void;
  onOffline: (offline: boolean, reload: () => void) => void;
  bannerIndex?: number;
  /** Changes when the player comes back from a page above Home: the carousels return to their start. */
  visit?: number;
  startScrolled?: boolean;
  backdrop?: boolean;
}) {
  const scroll = useRef<ScrollView>(null);
  const api = useApi();
  const open = useOpeners();
  const season = useSeasonalSkin() !== undefined;
  const shownIn = discoverShownIn();
  const needsEmail = useNeedsEmail(api.needsEmail, backdrop ? null : shownIn);
  const banners = useRail(
    single(() => api.banners(season)),
    [api, season],
  );
  const friends = useRail(
    single(() => api.friends()),
    [api],
  );
  const events = useRail(
    single(() => api.events()),
    [api],
  );
  const gameJam = useRail(offset => api.places('gameJam', offset), [api]);
  const popular = useRail(offset => api.places('popular', offset), [api]);
  const fresh = useRail(offset => api.places('new', offset), [api]);
  const favorites = useRail(offset => api.places('favorites', offset), [api]);
  const mine = useRail(offset => api.places('mine', offset), [api]);
  useEffect(() => onFavoritesChanged(favorites.reload), [favorites.reload]);

  const offline = isOffline([banners.state, events.state, popular.state]);
  const reload = () =>
    [
      banners,
      friends,
      events,
      gameJam,
      popular,
      fresh,
      favorites,
      mine,
    ].forEach(r => r.reload());
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onOffline(offline, reload), [offline]);
  useDiscoverSnapshot({
    banners: banners.state,
    played,
    popular: popular.state,
    friends: friends.state,
    fresh: fresh.state,
    events: events.state,
    favorites: favorites.state,
    mine: mine.state,
  });

  const playedState: RailState<Place> = {
    status: 'ready',
    items: played,
    hasMore: false,
  };
  const bannerList =
    banners.state.status === 'ready' ? banners.state.items : null;
  // Figma loading state: banner, Events, Jump back in and Popular as skeletons, nothing else yet.
  const firstLoad = [banners, events, popular].every(
    rail => rail.state.status === 'loading',
  );
  const places = (
    title: string,
    rail: typeof popular,
    key: CarouselKey | null,
  ) => (
    <Rail
      reset={visit}
      title={title}
      state={rail.state}
      loadingMore={rail.loadingMore}
      onEnd={rail.loadMore}
      keyOf={(place, i) => `${place.id}:${i}`}
      renderItem={(place, i) => (
        <PlaceCard
          place={place}
          onPress={() =>
            open.place(place, key ? { carousel: key, position: i } : UNTRACKED)
          }
        />
      )}
    />
  );

  return (
    <ScrollView
      ref={scroll}
      onContentSizeChange={() =>
        startScrolled && scroll.current?.scrollToEnd({ animated: false })
      }
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.scroll}
    >
      {needsEmail ? (
        <Notification
          title={t('SETTINGS_UNLOCK_TITLE')}
          body={t('SETTINGS_UNLOCK_BODY')}
          actionLabel={t('SETTINGS_ADD_EMAIL')}
          onAction={() => startAddEmail(shownIn)}
          style={styles.upgrade}
        />
      ) : null}
      <FeatureBanners
        reset={visit}
        banners={bannerList}
        loading={banners.state.status === 'loading'}
        initialIndex={bannerIndex}
        onOpen={(banner, i) =>
          open.place(banner.place, { carousel: 'featured', position: i })
        }
        onJump={(banner: Banner) => onJump(banner.place)}
      />
      <StreakWidget active={!backdrop} visit={visit} />
      {firstLoad ? (
        <>
          <Rail
            reset={visit}
            title={t('DISCOVER_EVENTS')}
            state={events.state}
            skeleton="event"
            keyOf={event => event.id}
            renderItem={() => null}
          />
          <Rail
            reset={visit}
            title={t('DISCOVER_JUMP_BACK_IN')}
            state={popular.state}
            keyOf={place => place.id}
            renderItem={() => null}
          />
          <Rail
            reset={visit}
            title={t('DISCOVER_POPULAR')}
            state={popular.state}
            keyOf={place => place.id}
            renderItem={() => null}
          />
        </>
      ) : (
        <>
          <CategoryChips onOpen={onCategory} reset={visit} />
          <Rail
            reset={visit}
            title={t('DISCOVER_JUMP_BACK_IN')}
            gap={space.xl}
            state={playedState}
            skeleton="compact"
            keyOf={place => place.id}
            renderItem={(place, i) => (
              <CompactRow
                place={place}
                onPress={() =>
                  open.place(place, { carousel: 'last_visited', position: i })
                }
              />
            )}
          />
          {gameJam.state.status === 'ready' &&
            places(t('DISCOVER_GAME_JAM'), gameJam, null)}
          {places(t('DISCOVER_POPULAR'), popular, 'most_active')}
          <Rail
            reset={visit}
            title={t('DISCOVER_FRIENDS_ONLINE')}
            count
            gap={space['44']}
            state={friends.state}
            skeleton="friend"
            keyOf={friend => friend.address}
            renderItem={(friend, i) => (
              <FriendCard
                name={friend.name}
                place={friend.place?.title}
                avatarUri={friend.picture}
                avatarBackdrop={friend.color}
                onPress={() =>
                  open.friend(friend, { carousel: 'friends', position: i })
                }
              />
            )}
          />
          {places(
            t('DISCOVER_NEW_IN_DECENTRALAND'),
            fresh,
            'new_in_decentraland',
          )}
          <Rail
            reset={visit}
            title={t('DISCOVER_EVENTS')}
            state={events.state}
            skeleton="event"
            keyOf={event => event.id}
            renderItem={event => (
              <EventCard
                event={event}
                now={now}
                onPress={() => open.event(event)}
              />
            )}
          />
          {places(t('DISCOVER_FAVORITES'), favorites, 'favorites')}
          {places(t('DISCOVER_MY_PLACES'), mine, 'my_places')}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: space['2xl'] },
  upgrade: { marginHorizontal: space['2xl'] + u(SIDE), marginTop: u(11) },
});
