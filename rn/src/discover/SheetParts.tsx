import { Fragment, ReactNode } from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import {
  AppText,
  Button,
  colors,
  DetailRow,
  Divider,
  HeroImage,
  IconButton,
  u,
  space,
} from '@dcl/ui-native';
import { t } from '../i18n';
import type { StatCell } from './stats';
import { Thumb } from './Thumb';
import type { VoteState } from './types';

/** Share, like and dislike of a place, before its JUMP IN (place and friend sheets). */
export function PlaceActions({
  vote,
  onShare,
  onVote,
}: {
  vote: VoteState;
  onShare: () => void;
  onVote: (vote: VoteState) => void;
}) {
  const toggle = (next: 'like' | 'dislike') =>
    onVote(vote === next ? null : next);
  return (
    <>
      <IconButton
        big
        icon="share"
        accessibilityLabel={t('COMMON_SHARE')}
        onPress={onShare}
      />
      <IconButton
        big
        icon={vote === 'like' ? 'likeFilled' : 'like'}
        accessibilityLabel={t('PLACE_LIKE')}
        selected={vote === 'like'}
        popOnSelect
        onPress={() => toggle('like')}
      />
      <IconButton
        big
        icon={vote === 'dislike' ? 'dislikeFilled' : 'dislike'}
        accessibilityLabel={t('PLACE_DISLIKE')}
        selected={vote === 'dislike'}
        popOnSelect
        onPress={() => toggle('dislike')}
      />
    </>
  );
}

export function JumpButton({
  onPress,
  glyph = true,
}: {
  onPress: () => void;
  glyph?: boolean;
}) {
  return (
    <View style={styles.jump}>
      <Button
        big
        fullWidth
        label={t('COMMON_JUMP_IN')}
        trailingIcon={glyph ? 'jumpIn' : undefined}
        onPress={onPress}
      />
    </View>
  );
}

/** The sheet's picture, with an optional overlay (event badges) and the download-size strip. */
export function Hero({
  image,
  downloadMb,
  style,
  children,
}: {
  image: string;
  downloadMb?: number | null;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  return (
    <HeroImage
      notice={
        downloadMb
          ? t('PLACE_DOWNLOAD_WARNING', { megabytes: downloadMb })
          : undefined
      }
      style={[styles.hero, style]}
    >
      <Thumb
        uri={image}
        width="100%"
        height="100%"
        radius={8}
        bordered={false}
      />
      {children}
    </HeroImage>
  );
}

/** Stat cells spread edge to edge with dividers between three, or at the two ends when there are fewer. */
export function StatRow({
  cells,
  layout,
  style,
}: {
  cells: StatCell[];
  layout: 'thirds' | 'ends';
  style?: StyleProp<ViewStyle>;
}) {
  if (cells.length === 0) {
    return null;
  }
  return (
    <View style={[styles.stats, style]}>
      {cells.map((cell, i) => (
        <Fragment key={cell.kind}>
          {layout === 'thirds' && i > 0 ? (
            <Divider vertical tone="pearl" />
          ) : null}
          <View
            style={
              cell.kind === 'location' &&
              (layout === 'ends' ? styles.statWide : styles.statShrinks)
            }
          >
            <DetailRow
              type={cell.type}
              value={cell.text}
              wide={layout === 'ends' && cell.kind === 'location'}
            />
          </View>
        </Fragment>
      ))}
    </View>
  );
}

export function Byline({ creator }: { creator: string }) {
  return creator ? (
    <AppText variant="B1" style={styles.by}>
      {t('COMMON_BY')}{' '}
      <AppText variant="Pill/Large" style={styles.creator}>
        {creator}
      </AppText>
    </AppText>
  ) : null;
}

const styles = StyleSheet.create({
  jump: { flex: 1 },
  // 15.25 dp has no token.
  hero: { marginTop: u(15.25) },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: space['26'],
  },
  statShrinks: { flexShrink: 1, minWidth: 0 },
  // Without a middle column the location spans both, clipped only past the other end's cell.
  statWide: { flex: 1, minWidth: 0, marginRight: space.lg },
  by: {
    marginTop: space['18'],
    lineHeight: u(15.5),
    color: colors.lavenderLight,
  },
  creator: { color: colors.white70 },
});
