import { Share, StyleSheet, View } from 'react-native';
import { AppText, IconButton, Skeleton, TagCategory, u } from '@dcl/ui-native';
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
  const toggle = (vote: 'like' | 'dislike') =>
    onVote(detail?.vote === vote ? null : vote);

  return (
    <SheetShell
      fraction={COLLAPSED}
      initial={initial}
      onClose={onClose}
      footer={
        <ActionRow>
          <IconButton
            big
            icon="share"
            accessibilityLabel={t('COMMON_SHARE')}
            onPress={onShare}
          />
          <IconButton
            big
            icon={detail?.vote === 'like' ? 'likeFilled' : 'like'}
            accessibilityLabel={t('PLACE_LIKE')}
            selected={detail?.vote === 'like'}
            onPress={() => toggle('like')}
          />
          <IconButton
            big
            icon={detail?.vote === 'dislike' ? 'dislikeFilled' : 'dislike'}
            accessibilityLabel={t('PLACE_DISLIKE')}
            selected={detail?.vote === 'dislike'}
            onPress={() => toggle('dislike')}
          />
          <JumpButton onPress={onJumpIn} />
        </ActionRow>
      }
    >
      {snap =>
        place && stats && detail ? (
          <View>
            <View style={styles.head}>
              <AppText
                variant="title"
                numberOfLines={2}
                style={styles.headText}
              >
                {place.title}
              </AppText>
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
  head: { flexDirection: 'row', alignItems: 'center', gap: u(9) },
  headText: { flex: 1, lineHeight: u(25.5) },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: u(5) },
  gap: { marginTop: u(10) },
  hero: { marginTop: u(16) },
  heroExpanded: { marginTop: u(15) },
  statsExpanded: { marginTop: u(16) },
  statSkeleton: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: u(16),
  },
});
