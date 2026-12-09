import { useState } from 'react';
import { Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import { AppText, Skeleton, TagCategory, u, space } from '@dcl/ui-native';
import { t } from '../i18n';
import { Place } from './api';
import { placeJumpLink } from './eventTime';
import { SheetShell, SheetSnap } from './SheetShell';
import {
  ActionRow,
  Byline,
  Description,
  Divider,
  HeartButton,
  Hero,
  JumpButton,
  PlaceActions,
  StatRow,
} from './SheetParts';
import { placeStats } from './stats';
import type { PlaceDetail, VoteState } from './types';

const COLLAPSED = 0.5775;

export const sharePlace = (place: Place) =>
  Share.share({
    message: t('SHARE_PLACE_MESSAGE', {
      place: place.title,
      link: placeJumpLink(place),
    }),
  }).catch(() => undefined);

function Skeletons() {
  return (
    <View>
      <Skeleton width="100%" height={17} radius={2} style={styles.gap} />
      <Skeleton width="100%" height={17} radius={2} style={styles.gap} />
      <Skeleton width="37%" height={15} radius={2} style={styles.gap} />
      <View style={styles.hero}>
        <Skeleton width="100%" height={183} radius={6} />
      </View>
      <View style={styles.statSkeleton}>
        {[0, 1, 2].map(i => (
          <Skeleton key={i} width={u(60)} height={20} radius={2} />
        ))}
      </View>
    </View>
  );
}

/** Place / world sheet. `detail` null renders the loading skeleton (buttons stay live). */
export function PlaceSheet({
  detail,
  initial,
  onClose,
  onJumpIn,
  onShare,
  onFavorite,
  onVote,
}: {
  detail: PlaceDetail | null;
  initial?: SheetSnap;
  onClose: () => void;
  onJumpIn: () => void;
  onShare: () => void;
  onFavorite: (on: boolean) => void;
  onVote: (vote: VoteState) => void;
}) {
  const place = detail?.place;
  const stats = place ? placeStats(place) : null;
  // The Figma sheet fits a two-line title; a one-line title takes that line off, so nothing is left empty.
  const { height } = useWindowDimensions();
  const [titleHeight, setTitleHeight] = useState(0);
  const oneLine = titleHeight > 0 && Math.round(titleHeight / u(25.5)) < 2;

  return (
    <SheetShell
      fraction={COLLAPSED - (oneLine ? u(25.5) / height : 0)}
      initial={initial}
      onClose={onClose}
      footer={
        <ActionRow>
          <PlaceActions
            vote={detail?.vote ?? null}
            onShare={onShare}
            onVote={onVote}
          />
          <JumpButton onPress={onJumpIn} />
        </ActionRow>
      }
    >
      {snap =>
        place && stats && detail ? (
          <View>
            <View style={styles.head}>
              <View
                style={styles.headText}
                onLayout={e => setTitleHeight(e.nativeEvent.layout.height)}
              >
                <AppText variant="title" numberOfLines={2} style={styles.title}>
                  {place.title}
                </AppText>
              </View>
              <HeartButton
                on={detail.favorite}
                onPress={() => onFavorite(!detail.favorite)}
              />
            </View>
            <Byline creator={place.creator} />
            <Hero
              image={place.image}
              downloadMb={detail.downloadMb}
              style={snap === 'expanded' ? styles.heroExpanded : undefined}
            />
            <StatRow
              cells={stats.cells}
              layout={stats.layout}
              style={snap === 'expanded' ? styles.statsExpanded : undefined}
            />
            {snap === 'expanded' ? (
              <View>
                <Divider />
                {place.description ? (
                  <Description text={place.description} />
                ) : null}
                {place.categories?.length ? (
                  <>
                    <Divider />
                    <View style={styles.chips}>
                      {place.categories.map(category => (
                        <TagCategory
                          key={category}
                          icon={false}
                          label={category}
                        />
                      ))}
                    </View>
                  </>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : (
          <Skeletons />
        )
      }
    </SheetShell>
  );
}

const styles = StyleSheet.create({
  // The heart sits 9 dp after the title and is centred on it, not on the byline.
  head: { flexDirection: 'row', alignItems: 'center', gap: space['18'] },
  headText: { flex: 1 },
  title: { lineHeight: u(25.5) },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space['10'] },
  gap: { marginTop: space['20'] },
  hero: { marginTop: space.xl },
  heroExpanded: { marginTop: space['30'] },
  statsExpanded: { marginTop: space.xl },
  statSkeleton: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: space.xl,
  },
});
