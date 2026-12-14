import { ReactElement, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import {
  AppText,
  Button,
  colors,
  DiscoverCardSkeleton,
  fonts,
  Icon,
  Skeleton,
  space,
  u,
} from '@dcl/ui-native';
import type { DiscoverEvent, Place } from '../discover/api';
import { EventCard, PlaceCard } from '../discover/Cards';
import { t } from '../i18n';
import { KebabAction, KebabMenu } from './KebabMenu';
import type { Loaded } from './useLoad';
import type { DiscoverFeed, SceneInfo } from './types';

export type DiscoverPanelProps = {
  scene: SceneInfo | null;
  feed: Loaded<DiscoverFeed>;
  now: number;
  onPlace: (place: Place) => void;
  onEvent: (event: DiscoverEvent) => void;
  onExploreMore: () => void;
  onKebab: (action: KebabAction) => void;
  onRetry: () => void;
  /** Gallery states: kebab already open, list scrolled to the end. */
  initialKebabOpen?: boolean;
  scrolledToEnd?: boolean;
};

/** A titled horizontal rail. Only the cards near the screen mount, so the images the GPU has to hold
 * stay few (the whole feed at once thrashes its texture cache). */
function Section<T extends { id: string }>({
  title,
  data,
  renderItem,
}: {
  title: string;
  data: T[];
  renderItem: (item: T) => ReactElement;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionTitle}>
        <AppText variant="H4" style={styles.sectionLabel}>
          {title}
        </AppText>
      </View>
      <FlatList
        horizontal
        data={data}
        keyExtractor={item => item.id}
        renderItem={({ item }) => renderItem(item)}
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={3}
        removeClippedSubviews={false}
        showsHorizontalScrollIndicator={false}
        nestedScrollEnabled
        contentContainerStyle={styles.rail}
      />
    </View>
  );
}

function Loading() {
  return (
    <View style={styles.section}>
      <Skeleton width={u(90)} height={u(16)} radius={u(4)} />
      <View style={styles.rail}>
        <DiscoverCardSkeleton type="place" />
        <DiscoverCardSkeleton type="place" />
      </View>
    </View>
  );
}

export function DiscoverPanel({
  scene,
  feed,
  now,
  onPlace,
  onEvent,
  onExploreMore,
  onKebab,
  onRetry,
  initialKebabOpen = false,
  scrolledToEnd = false,
}: DiscoverPanelProps) {
  const [kebabOpen, setKebabOpen] = useState(initialKebabOpen);
  const list = useRef<ScrollView>(null);
  useEffect(() => {
    if (scrolledToEnd) {
      const id = setTimeout(
        () => list.current?.scrollToEnd({ animated: false }),
        50,
      );
      return () => clearTimeout(id);
    }
  }, [scrolledToEnd]);

  const body = () => {
    if (feed.status === 'loading') {
      return <Loading />;
    }
    if (feed.status === 'error') {
      return (
        <View style={styles.error}>
          <AppText variant="body" style={styles.errorText}>
            {t('MENU_PLACE_ERROR')}
          </AppText>
          <Pressable accessibilityRole="button" onPress={onRetry}>
            <AppText variant="button" style={styles.retry}>
              {t('MENU_RETRY')}
            </AppText>
          </Pressable>
        </View>
      );
    }
    const { featured, gameJam, events } = feed.data;
    return (
      <>
        {featured.length > 0 && (
          <Section
            title={t('MENU_FEATURED')}
            data={featured}
            renderItem={place => (
              <PlaceCard place={place} onPress={() => onPlace(place)} />
            )}
          />
        )}
        {gameJam.length > 0 && (
          <Section
            title={t('DISCOVER_GAME_JAM')}
            data={gameJam}
            renderItem={place => (
              <PlaceCard place={place} onPress={() => onPlace(place)} />
            )}
          />
        )}
        {events.length > 0 && (
          <Section
            title={t('MENU_EVENTS')}
            data={events}
            renderItem={event => (
              <EventCard
                event={event}
                now={now}
                onPress={() => onEvent(event)}
              />
            )}
          />
        )}
        <View style={styles.explore}>
          <Button
            tone="outline"
            fullWidth
            label={t('MENU_EXPLORE_MORE')}
            onPress={onExploreMore}
          />
        </View>
      </>
    );
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.titles}>
          <AppText variant="Modal/Title" numberOfLines={1} style={styles.title}>
            {scene?.title ?? t('MENU_UNKNOWN_SCENE')}
          </AppText>
          {!!scene?.creator && (
            <View style={styles.creator}>
              <AppText variant="Caption1" style={styles.by}>
                {t('COMMON_BY')}
              </AppText>
              <AppText
                variant="Caption1"
                numberOfLines={1}
                style={styles.creatorName}
              >
                {scene.creator}
              </AppText>
            </View>
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('MENU_MORE_OPTIONS')}
          hitSlop={u(11)}
          onPress={() => setKebabOpen(open => !open)}
          style={styles.kebab}
        >
          <View style={styles.kebabIcon}>
            <Icon name="kebab" size={KEBAB_ICON} color={colors.snow} />
          </View>
        </Pressable>
      </View>
      <ScrollView
        ref={list}
        style={styles.list}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews={false}
        contentContainerStyle={styles.content}
      >
        {body()}
      </ScrollView>
      {kebabOpen && (
        <>
          <Pressable
            accessibilityLabel={t('MENU_CLOSE')}
            style={StyleSheet.absoluteFill}
            onPress={() => setKebabOpen(false)}
          />
          <View style={styles.popover}>
            <KebabMenu
              onSelect={action => {
                setKebabOpen(false);
                onKebab(action);
              }}
            />
          </View>
        </>
      )}
    </View>
  );
}

/** Figma `Button/Filter` is 46 x 78 px and its 57.8 px `Icon/Base` Menu-Dot overflows it. */
const KEBAB_ICON = 28.9;

const styles = StyleSheet.create({
  root: { flex: 1 },
  // The scene header stays put; the lists scroll under it.
  header: {
    flexDirection: 'row',
    gap: space.lg,
    paddingTop: space.xl,
    paddingHorizontal: space['2xl'],
  },
  list: { marginTop: space.lg },
  explore: { paddingRight: space['2xl'] },
  content: {
    gap: space.lg,
    paddingLeft: space['2xl'],
    paddingBottom: space['2xl'],
  },
  // Figma `Scene-Info`: 80 px (title 46 + 4 + creator 29).
  titles: { flex: 1, gap: space['3xs'], minHeight: u(40) },
  title: { fontFamily: fonts.semibold, color: colors.snow },
  creator: { flexDirection: 'row', gap: space['3xs'] },
  by: { color: colors.lavenderLight, lineHeight: u(14.5) },
  creatorName: { flexShrink: 1, color: colors.snow, lineHeight: u(14.5) },
  kebab: { width: u(23), height: u(39) },
  // Figma puts the icon's frame at +10 px, +10 px from the button's corner, so its dots sit right of
  // the button's centre.
  kebabIcon: { position: 'absolute', left: u(5), top: u(5) },
  section: { gap: space['20'] },
  // Figma `Title` frame: 40 px high with the 34 px label centred.
  sectionTitle: { height: u(20), justifyContent: 'center' },
  sectionLabel: { color: colors.pearl },
  rail: { gap: space.xl, paddingRight: space['2xl'] },
  error: {
    alignItems: 'center',
    gap: space['10'],
    paddingRight: space['2xl'],
  },
  errorText: { fontSize: u(13), color: colors.white70 },
  retry: { color: colors.ruby, fontSize: u(14) },
  // Figma: the menu hangs 113 px below the panel top, 50 px in from its right edge.
  popover: { position: 'absolute', top: u(56.5), right: u(25) },
});
