import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  AppText,
  BadgeBar,
  BadgeDCL,
  BadgeProfileRow,
  BadgeSmall,
  PillButton,
  Spinner,
  colors,
  space,
  u,
} from '@dcl/ui-native';
import { trackEvent } from '../analytics';
import { getLocale, I18nKey, t } from '../i18n';
import {
  Achievement,
  CATEGORIES,
  Category,
  loadBadges,
  loadScenes,
  SceneGroup,
} from './badges';
import type { Place } from '../discover/api';

const LABEL: Record<Category, I18nKey> = {
  All: 'BADGES_ALL',
  Explorer: 'BADGES_EXPLORER',
  Collector: 'BADGES_COLLECTOR',
  Creator: 'BADGES_CREATOR',
  Socializer: 'BADGES_SOCIALIZER',
  Builder: 'BADGES_BUILDER',
  Scene: 'BADGES_SCENE',
};

type Result<T> =
  | { status: 'loading' | 'error' }
  | { status: 'ready'; items: T[] };

type Source = {
  data: Result<Achievement>;
  retry: () => void;
  scenes?: SceneGroup[];
};

export function useBadges(address?: string): Source {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{
    address: string;
    data: Result<Achievement>;
  }>();
  const valid = !!address && /^0x[0-9a-f]{40}$/i.test(address);
  useEffect(() => {
    if (!valid) return;
    const request = new AbortController();
    const receive = (data: Result<Achievement>) => {
      if (!request.signal.aborted) setResult({ address, data });
    };
    receive({ status: 'loading' });
    loadBadges(address, request.signal)
      .then(items => receive({ status: 'ready', items }))
      .catch(() => receive({ status: 'error' }));
    return () => request.abort();
  }, [address, attempt, valid]);
  const data: Result<Achievement> = !valid
    ? { status: 'ready', items: [] }
    : result && result.address === address
    ? result.data
    : { status: 'loading' };
  return { data, retry: () => retry(n => n + 1) };
}

function Message({
  status,
  retry,
}: {
  status: Result<Achievement>['status'];
  retry: () => void;
}) {
  if (status === 'loading') return <Spinner />;
  return (
    <View style={styles.message}>
      <AppText variant="B1">
        {t(status === 'error' ? 'BADGES_FAILED' : 'BADGES_EMPTY')}
      </AppText>
      {status === 'error' && (
        <PillButton label={t('COMMON_TRY_AGAIN')} onPress={retry} />
      )}
    </View>
  );
}

export function BadgeShelf({
  source,
  select,
  selected,
  player,
}: {
  player?: boolean;
  source: Source;
  select: (id: string) => void;
  selected?: string;
}) {
  const { data, retry } = source;
  if (data.status !== 'ready')
    return <Message status={data.status} retry={retry} />;
  const earned = data.items
    .filter(b => b.earned)
    .sort((a, b) => b.date - a.date)
    .slice(0, 6);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={player && styles.playerShelf}
      contentContainerStyle={[styles.shelf, player && styles.squareShelf]}
    >
      {Array.from({ length: 6 }, (_, i) => {
        const badge = earned[i];
        return (
          <BadgeProfileRow
            key={badge?.id ?? i}
            selected={!!badge && selected === badge.id}
            image={badge ? { uri: badge.image } : undefined}
            onPress={badge ? () => select(badge.id) : undefined}
          />
        );
      })}
    </ScrollView>
  );
}

function Preview({ badge, wide }: { badge: Achievement; wide?: boolean }) {
  const { tiers, steps, next } = badge;
  const reached = tiers.filter(tier => tier.criteria.steps <= steps);
  const [index, setIndex] = useState(Math.max(0, reached.length - 1));
  const tier = tiers[index];
  const locked =
    !badge.earned || (tier !== undefined && tier.criteria.steps > steps);
  const month = badge.date
    ? new Date(badge.date).toLocaleDateString(getLocale().replace('_', '-'), {
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : '';
  return (
    <ScrollView
      key={badge.id}
      style={[styles.preview, wide && styles.playerPreview]}
      contentContainerStyle={styles.previewContent}
    >
      <Image
        source={{ uri: tier?.assets['2d'].normal ?? badge.image }}
        style={[styles.art, wide && styles.playerArt, locked && styles.locked]}
      />
      <AppText variant="H4" style={styles.center}>
        {badge.name}
      </AppText>
      <AppText variant="Tags" style={styles.muted}>
        {!locked ? t('BADGES_UNLOCKED', { month }) : t('BADGES_LOCKED')}
      </AppText>
      {!!tiers.length && (
        <View style={styles.tiers}>
          {tiers.map((item, i) => (
            <BadgeSmall
              key={item.tierName}
              image={{ uri: item.assets['2d'].normal }}
              state={index === i ? 'selected' : 'default'}
              locked={item.criteria.steps > steps}
              onPress={() => {
                setIndex(i);
                trackEvent('badge_ui_click', {
                  badge: badge.id,
                  tier: item.tierName,
                });
              }}
            />
          ))}
        </View>
      )}
      {tier && <AppText variant="B2">{tier.tierName}</AppText>}
      <AppText variant="B1" style={styles.center}>
        {tier?.description ?? badge.description}
      </AppText>
      {next && (
        <View style={styles.progress}>
          <AppText variant="B4">
            {t('BADGES_NEXT', { name: next.tierName })}
          </AppText>
          <BadgeBar value={steps / next.criteria.steps} />
          <AppText variant="B4">
            {steps} / {next.criteria.steps}
          </AppText>
        </View>
      )}
    </ScrollView>
  );
}

export function BadgePanel({
  source,
  own,
  widePlayer,
  initialCategory = 'All',
  initial,
  onJump,
}: {
  source: Source;
  own: boolean;
  widePlayer?: boolean;
  initialCategory?: Category;
  initial?: string;
  onJump?: (place: Place) => void;
}) {
  const [category, setCategory] = useState<Category>(initialCategory);
  const [id, setId] = useState(initial);
  const [scenes, setScenes] = useState<Result<SceneGroup>>({
    status: 'loading',
  });
  const [attempt, retry] = useState(0);
  const { data } = source;
  useEffect(() => {
    if (category !== 'Scene' || data.status !== 'ready') return;
    if (source.scenes) {
      setScenes({ status: 'ready', items: source.scenes });
      return;
    }
    const request = new AbortController();
    setScenes({ status: 'loading' });
    loadScenes(data.items, request.signal)
      .then(items => {
        if (!request.signal.aborted) setScenes({ status: 'ready', items });
      })
      .catch(() => {
        if (!request.signal.aborted) setScenes({ status: 'error' });
      });
    return () => request.abort();
  }, [category, data, attempt, source.scenes]);
  if (data.status !== 'ready')
    return <Message status={data.status} retry={source.retry} />;
  const groups =
    category === 'Scene' && scenes.status === 'ready' ? scenes.items : [];
  const items =
    category === 'Scene'
      ? groups.flatMap(g => g.badges)
      : data.items.filter(b => category === 'All' || b.category === category);
  const selected = items.find(b => b.id === id) ?? items[0];
  const select = (badge: string) => {
    setId(badge);
    trackEvent('badge_ui_click', { badge, category, own });
  };
  const grid = (list: Achievement[]) => (
    <View style={styles.grid}>
      {list.map(b => (
        <View key={b.id} style={styles.cell}>
          <BadgeDCL
            image={{ uri: b.image }}
            name={b.name}
            state={selected?.id === b.id ? 'selected' : 'default'}
            locked={!b.earned}
            progress={b.next ? b.steps / b.next.criteria.steps : undefined}
            onPress={() => select(b.id)}
            style={styles.tile}
          />
        </View>
      ))}
    </View>
  );
  return (
    <View style={[styles.panel, widePlayer && styles.widePanel]}>
      {selected && (
        <Preview key={selected.id} wide={widePlayer} badge={selected} />
      )}
      <View style={[styles.browser, widePlayer && styles.wideBrowser]}>
        {own && (
          <View>
            <BadgeShelf
              selected={selected?.id}
              source={source}
              select={badge => {
                setCategory('All');
                select(badge);
              }}
            />
          </View>
        )}
        <View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[
              styles.categories,
              widePlayer && styles.playerCategories,
            ]}
          >
            {CATEGORIES.map(c => (
              <PillButton
                key={c}
                selected={category === c}
                color={widePlayer ? 'Lavender' : 'Ruby'}
                label={t(LABEL[c])}
                onPress={() => {
                  setCategory(c);
                  setId(undefined);
                  trackEvent('badge_ui_click', { category: c, own });
                }}
              />
            ))}
          </ScrollView>
        </View>
        <ScrollView key={category} contentContainerStyle={styles.list}>
          {!items.length ? (
            <Message
              status={category === 'Scene' ? scenes.status : 'ready'}
              retry={() => retry(n => n + 1)}
            />
          ) : category === 'Scene' ? (
            groups.map(group => (
              <View key={group.owner.kind + group.owner.key}>
                <View style={styles.scene}>
                  <View style={styles.browser}>
                    <AppText variant="H5">
                      {group.place?.title ?? group.owner.key}
                    </AppText>
                    {!group.incomplete && (
                      <AppText variant="B4">
                        {t('BADGES_EARNED', {
                          earned: group.badges.filter(b => b.earned).length,
                          total: group.badges.length,
                        })}
                      </AppText>
                    )}
                    {group.incomplete && (
                      <PillButton
                        label={t('COMMON_TRY_AGAIN')}
                        onPress={() => retry(n => n + 1)}
                      />
                    )}
                  </View>
                  {group.place && onJump && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('COMMON_JUMP_IN')}
                      style={styles.jump}
                      onPress={() => {
                        if (group.place) {
                          trackEvent('badge_ui_click', {
                            action: 'jump_in',
                            scene: group.owner.key,
                            own,
                          });
                          onJump(group.place);
                        }
                      }}
                    >
                      <AppText variant="B4">{t('COMMON_JUMP_IN')}</AppText>
                    </Pressable>
                  )}
                </View>
                {grid(group.badges)}
              </View>
            ))
          ) : (
            grid(items)
          )}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1, flexDirection: 'row', gap: u(12) },
  widePanel: { marginLeft: -u(265.5), gap: 0 },
  playerPreview: {
    width: u(265.5),
    marginTop: -u(103),
    paddingTop: u(41),
    backgroundColor: 'transparent',
  },
  playerArt: { width: u(125), height: u(125) },
  browser: { flex: 1 },
  wideBrowser: {
    backgroundColor: colors.black20,
    paddingHorizontal: space.xl,
    borderTopLeftRadius: u(7),
    borderTopRightRadius: u(7),
  },
  message: { paddingVertical: u(10), alignItems: 'center', gap: u(8) },
  playerShelf: { backgroundColor: colors.black20 },
  squareShelf: { borderRadius: 0 },
  shelf: {
    flexGrow: 1,
    justifyContent: 'space-between',
    gap: space.xs,
    paddingVertical: space.lg,
    paddingHorizontal: space.xl,
    backgroundColor: colors.black20,
    borderRadius: u(7),
  },
  preview: {
    width: '33%',
    flexGrow: 0,
    backgroundColor: colors.black40,
    borderRadius: u(12),
  },
  previewContent: { alignItems: 'center', padding: u(10), gap: u(5) },
  art: { width: u(86), height: u(86), resizeMode: 'contain' },
  locked: { opacity: 0.35 },
  center: { textAlign: 'center' },
  muted: { color: colors.lavenderLight },
  progress: { alignSelf: 'stretch', gap: u(5) },
  tiers: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: u(5),
    paddingVertical: u(4),
  },
  playerCategories: { gap: space['30'], paddingVertical: space.xl },
  categories: { gap: u(6), paddingVertical: u(8) },
  list: { paddingBottom: u(16) },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '25%', padding: u(3) },
  tile: { width: '100%' },
  scene: { flexDirection: 'row', alignItems: 'center', paddingVertical: u(6) },
  jump: { backgroundColor: colors.ruby, padding: u(10), borderRadius: u(8) },
});
