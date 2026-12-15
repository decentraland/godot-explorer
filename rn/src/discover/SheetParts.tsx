import { Fragment, ReactNode } from 'react';
import {
  Animated,
  Linking,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import {
  AppText,
  Button,
  colors,
  DetailRow,
  Icon,
  IconButton,
  u,
  space,
  radius,
  useTogglePop,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { splitLinks } from './links';
import type { StatCell } from './stats';
import { Thumb } from './Thumb';
import type { VoteState } from './types';

const HERO_RATIO = 368 / 624;

export function HeartButton({
  on,
  onPress,
}: {
  on: boolean;
  onPress: () => void;
}) {
  const pop = useTogglePop(on);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('PLACE_FAVORITE')}
      accessibilityState={{ selected: on }}
      hitSlop={10}
      onPress={() => {
        pop.arm();
        onPress();
      }}
    >
      <Animated.View style={pop.style}>
        <Icon
          name={on ? 'favFilled' : 'fav'}
          size={36}
          color={on ? colors.lavenderLight : colors.snow}
        />
      </Animated.View>
    </Pressable>
  );
}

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

export function ActionRow({ children }: { children: ReactNode }) {
  return <View style={styles.actions}>{children}</View>;
}

/** Hero image with an optional overlay (event badges) and the download-size strip. */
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
    <View style={[styles.hero, style]}>
      <Thumb
        uri={image}
        width="100%"
        height="100%"
        radius={8}
        bordered={false}
      />
      {children}
      {downloadMb ? (
        <View style={styles.strip}>
          <Icon name="alert" size={16} color={colors.snow} />
          <AppText variant="Caption1">
            {t('PLACE_DOWNLOAD_WARNING', { megabytes: downloadMb })}
          </AppText>
        </View>
      ) : null}
    </View>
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
            <View style={styles.statRule} />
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

export function Description({ text }: { text: string }) {
  return (
    <View>
      <AppText variant="H6" style={styles.descLabel}>
        {t('COMMON_DESCRIPTION')}
      </AppText>
      <AppText variant="B1" style={styles.desc}>
        {splitLinks(text).map((part, i) =>
          part.url ? (
            <Text
              key={i}
              style={styles.link}
              onPress={() => Linking.openURL(part.url!).catch(() => undefined)}
            >
              {part.text}
            </Text>
          ) : (
            part.text
          ),
        )}
      </AppText>
    </View>
  );
}

export const Divider = () => <View style={styles.rule} />;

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

export const SKELETON_HERO_RATIO = HERO_RATIO;

const styles = StyleSheet.create({
  jump: { flex: 1 },
  actions: { flexDirection: 'row', gap: space['18'] },
  hero: {
    width: '100%',
    aspectRatio: 1 / HERO_RATIO,
    overflow: 'hidden',
    borderRadius: radius.xl,
    borderWidth: u(1 / 3),
    borderColor: colors.lavenderLight,
    marginTop: u(15.25),
  },
  strip: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: u(24),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    backgroundColor: colors.shadow90,
  },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: space['26'],
  },
  statRule: {
    width: StyleSheet.hairlineWidth,
    height: u(24),
    backgroundColor: colors.pearl,
  },
  statShrinks: { flexShrink: 1, minWidth: 0 },
  // Without a middle column the location spans both, clipped only past the other end's cell.
  statWide: { flex: 1, minWidth: 0, marginRight: space.lg },
  descLabel: { color: colors.lavender50, textTransform: 'uppercase' },
  desc: { marginTop: space['14'], color: colors.pearl },
  link: { color: colors.periwinkle },
  rule: {
    height: 1,
    backgroundColor: colors.white30,
    marginTop: space['44'],
    marginBottom: u(17),
  },
  by: {
    marginTop: space['18'],
    lineHeight: u(15.5),
    color: colors.lavenderLight,
  },
  creator: { color: colors.white70 },
});
