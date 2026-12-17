import { useState } from 'react';
import { Share, StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  Description,
  Divider,
  SheetTitle,
  Skeleton,
  TagCategory,
  u,
  space,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { Place } from './api';
import { placeJumpLink } from './eventTime';
import { SheetShell, SheetSnap } from './SheetShell';
import { Byline, Hero, JumpButton, PlaceActions, StatRow } from './SheetParts';
import { placeStats } from './stats';
import type { PlaceDetail, VoteState } from './types';

const COLLAPSED = 0.5775;
// The Name-Fav row is 51 with two title lines and the 36 heart with one: 15 less, not a whole 25.5 line.
const ONE_LINE_SAVING = u(15);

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
      fraction={COLLAPSED - (oneLine ? ONE_LINE_SAVING / height : 0)}
      initial={initial}
      onClose={onClose}
      footer={
        <>
          <PlaceActions
            vote={detail?.vote ?? null}
            onShare={onShare}
            onVote={onVote}
          />
          <JumpButton onPress={onJumpIn} />
        </>
      }
    >
      {snap =>
        place && stats && detail ? (
          <View>
            <SheetTitle
              title={place.title}
              numberOfLines={2}
              onHeight={setTitleHeight}
              favorite={{
                on: detail.favorite,
                label: t('PLACE_FAVORITE'),
                onPress: () => onFavorite(!detail.favorite),
              }}
            />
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
                <Divider tone="white30" style={styles.rule} />
                {place.description ? (
                  <Description
                    label={t('COMMON_DESCRIPTION')}
                    text={place.description}
                  />
                ) : null}
                {place.categories?.length ? (
                  <>
                    <Divider tone="white30" style={styles.rule} />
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space['10'] },
  gap: { marginTop: space['20'] },
  hero: { marginTop: space.xl },
  heroExpanded: { marginTop: space['30'] },
  statsExpanded: { marginTop: space.xl },
  // 17 dp has no token.
  rule: { marginTop: space['44'], marginBottom: u(17) },
  statSkeleton: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: space.xl,
  },
});
