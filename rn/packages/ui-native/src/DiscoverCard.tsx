import { ReactNode, useState } from 'react';
import {
  Image,
  Pressable,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { AppText } from './AppText';
import { Icon, IconName } from './Icon';
import { ImageNotFound } from './ImageNotFound';
import { Skeleton } from './Skeleton';
import { colors, fonts, radius, space } from './tokens';
import { u } from './scale';

/** Card widths and image heights in dp (Figma 294×156 / 406×240 / 380×120); backIn's width is a max. */
export const DISCOVER_CARD = {
  place: { width: 147, image: 78 },
  event: { width: 203, image: 120 },
  backIn: { width: 190, image: 60 },
} as const;

export type DetailType =
  | 'players'
  | 'likes'
  | 'coords'
  | 'world'
  | 'date'
  | 'duration';

const DETAIL_ICON: Record<DetailType, IconName> = {
  players: 'players',
  likes: 'like',
  coords: 'location',
  world: 'world',
  date: 'calendar',
  duration: 'clock',
};

/** Figma `Detail`: an `Icon/Base` 32 and an `Input/Value` Regular 30 value; World truncates at 148.
 * Figma Detail: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=790-3188
 */
export function DetailRow({
  type,
  value,
  wide = false,
}: {
  type: DetailType;
  value: string;
  /** A world name that may use the whole width its parent gives it, not one column's. */
  wide?: boolean;
}) {
  return (
    <View style={[styles.detail, wide && styles.detailWide]}>
      <Icon name={DETAIL_ICON[type]} size={16} color={colors.snow} />
      <AppText
        numberOfLines={1}
        style={[
          styles.detailText,
          type === 'world' && !wide && styles.detailWorld,
          wide && styles.detailTextWide,
        ]}
      >
        {value}
      </AppText>
    </View>
  );
}

type Common = {
  title: string;
  /** Thumbnail URL; empty or failing shows `ImageNotFound`. */
  image?: string;
  /** Tried once when `image` fails, before `ImageNotFound`. */
  fallbackImage?: string;
  /** Drawn in place of `image` (mock art). */
  art?: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
};

/** Figma `Cards-Discovery`: Places (image, title, players + likes), Event (image with the tag
 * row, title, "by" creator) and BackIn (square image beside a two-line title). `ImageNotFound` is
 * the deep-purple box with the crossed image.
 * Figma Cards-Discovery: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=790-3141
 */
export function DiscoverCard(
  props: Common &
    (
      | { type: 'place'; users?: string; likeRate?: string }
      | { type: 'event'; byLabel: string; creator: string; tags?: ReactNode }
      | { type: 'backIn' }
    ),
) {
  const { title, image, fallbackImage, art, onPress, style } = props;
  const [failed, setFailed] = useState(false);
  const [retried, setRetried] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const event = props.type === 'event';
  const size = DISCOVER_CARD[props.type];
  const missing = !art && (!image || failed);
  // Skeleton until the picture is there; the outline and the picture then appear together.
  const pending = !art && !missing && !loaded;
  const imageProps = {
    source: { uri: retried ? fallbackImage : image },
    style: [styles.fill, pending && styles.invisible],
    resizeMode: 'cover' as const,
    resizeMethod: 'resize' as const,
    // The skeleton covers the wait; Android's default 300 ms fade would delay the picture again.
    fadeDuration: 0,
    onLoad: () => setLoaded(true),
    onError: () =>
      fallbackImage && !retried ? setRetried(true) : setFailed(true),
  };
  if (props.type === 'backIn') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        onPress={onPress}
        style={({ pressed }) => [
          styles.backIn,
          { maxWidth: u(size.width) },
          pressed && styles.pressed,
          style,
        ]}
      >
        {missing ? (
          <ImageNotFound iconSize={28} style={styles.backInImage} />
        ) : (
          <View
            style={[
              styles.image,
              styles.backInImage,
              pending && styles.noOutline,
            ]}
          >
            {art ?? <Image {...imageProps} />}
            {pending && (
              <Skeleton
                width="100%"
                height={DISCOVER_CARD.backIn.image}
                radius={4}
                style={styles.fill}
              />
            )}
          </View>
        )}
        <View style={styles.backInContent}>
          <AppText numberOfLines={2} style={styles.placeTitle}>
            {title}
          </AppText>
        </View>
      </Pressable>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [
        { width: u(size.width) },
        pressed && styles.pressed,
        style,
      ]}
    >
      <View
        style={[
          styles.image,
          { height: u(size.image) },
          pending && styles.noOutline,
          missing &&
            (event ? styles.missingEvent : [styles.missing, styles.lavender50]),
        ]}
      >
        {art ?? (missing ? null : <Image {...imageProps} />)}
        {pending && (
          <Skeleton
            width="100%"
            height={size.image}
            radius={4}
            style={styles.fill}
          />
        )}
        {event ? (
          <View style={styles.eventInner} pointerEvents="none">
            <View style={styles.tags}>{props.tags}</View>
            {missing && (
              <View style={styles.eventIcon}>
                <Icon name="imageOff" size={40} color={colors.lavender70} />
              </View>
            )}
          </View>
        ) : (
          missing && (
            <View style={styles.centre} pointerEvents="none">
              <Icon name="imageOff" size={36} color={colors.lavender70} />
            </View>
          )
        )}
      </View>
      {props.type === 'event' ? (
        <View style={styles.eventContent}>
          <AppText numberOfLines={1} style={styles.eventTitle}>
            {title}
          </AppText>
          <View style={styles.creator}>
            <AppText style={[styles.small, styles.by]}>{props.byLabel}</AppText>
            <AppText numberOfLines={1} style={[styles.small, styles.shrink]}>
              {props.creator}
            </AppText>
          </View>
        </View>
      ) : (
        <View style={styles.placeContent}>
          <AppText numberOfLines={1} style={styles.placeTitle}>
            {title}
          </AppText>
          <View style={styles.stats}>
            {props.users !== undefined && (
              <View style={styles.stat}>
                <Icon name="players" size={14} color={colors.snow} />
                <AppText style={styles.small}>{props.users}</AppText>
              </View>
            )}
            {props.likeRate !== undefined && (
              <View style={styles.stat}>
                <Icon name="like" size={14} color={colors.snow} />
                <AppText style={styles.small}>{props.likeRate}</AppText>
              </View>
            )}
          </View>
        </View>
      )}
    </Pressable>
  );
}

/** Figma `Card-Discover-Skeleton`: the loaded card's exact size, built from `Skeleton`.
 * Figma Card-Discover-Skeleton: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=806-88
 */
export function DiscoverCardSkeleton({
  type,
}: {
  type: 'place' | 'event' | 'backIn' | 'friend' | 'category';
}) {
  if (type === 'backIn') {
    return (
      <View style={styles.backInSkeleton}>
        <Skeleton width={u(60)} height={60} radius={4} />
        <View style={[styles.placeSkeleton, styles.grow]}>
          <Skeleton width="100%" height={14} />
          <Skeleton width="100%" height={14} />
        </View>
      </View>
    );
  }
  if (type === 'friend') {
    return (
      <View style={styles.friendSkeleton}>
        <Skeleton width={u(80)} height={80} radius={40} />
        <View style={styles.friendLines}>
          <Skeleton width="100%" height={14} />
          <Skeleton width="100%" height={14} />
        </View>
      </View>
    );
  }
  if (type === 'category') {
    return (
      <View style={styles.categorySkeleton}>
        <Skeleton width={u(60)} height={60} radius={4} />
        <Skeleton width="100%" height={11} />
      </View>
    );
  }
  const size = DISCOVER_CARD[type];
  const event = type === 'event';
  return (
    <View style={{ width: u(size.width) }}>
      <Skeleton width="100%" height={size.image} radius={4} />
      <View style={event ? styles.eventSkeleton : styles.placeSkeleton}>
        <Skeleton width="100%" height={event ? 17 : 14} />
        <Skeleton width="100%" height={event ? 14.5 : 14} />
      </View>
    </View>
  );
}

const SMALL_LINE = u(14.5);

const styles = StyleSheet.create({
  pressed: { opacity: 0.85 },
  image: {
    width: '100%',
    borderRadius: radius.sm,
    borderWidth: u(0.3),
    borderColor: colors.lavenderLight,
    overflow: 'hidden',
  },
  fill: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  invisible: { opacity: 0 },
  noOutline: { borderColor: 'transparent' },
  missing: { backgroundColor: colors.deepPurple50 },
  lavender50: { borderColor: colors.lavender50 },
  missingEvent: { backgroundColor: colors.deepPurple40 },
  centre: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  eventInner: {
    flex: 1,
    paddingTop: space.md,
    paddingBottom: space.sm,
    paddingHorizontal: space.md,
  },
  tags: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  eventIcon: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: space.md,
  },
  placeContent: {
    paddingTop: space['14'],
    paddingBottom: space['18'],
    gap: space.sm,
  },
  backIn: { flexDirection: 'row', alignSelf: 'flex-start', gap: space['20'] },
  backInImage: {
    // ImageNotFound's `flex: 1` would make the native basis 0, ignoring the width.
    flex: 0,
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    width: u(DISCOVER_CARD.backIn.image),
    height: u(DISCOVER_CARD.backIn.image),
  },
  // Figma Cards-Discovery BackIn: the title hugs its text up to 240 px.
  backInContent: {
    flexShrink: 1,
    justifyContent: 'center',
    paddingTop: space['14'],
    paddingBottom: space['18'],
  },
  eventContent: {
    paddingTop: space['20'],
    paddingBottom: space.lg,
    gap: space.sm,
  },
  placeTitle: {
    fontFamily: fonts.semibold,
    fontSize: u(13),
    lineHeight: u(15.5),
    color: colors.snow,
  },
  // The frame's line: an emoji's fallback font would make the card, and the whole rail, taller.
  eventTitle: {
    fontFamily: fonts.semibold,
    fontSize: u(14),
    lineHeight: u(17),
    color: colors.snow,
  },
  // Without players or likes the row stays, so every card in a rail keeps the same height.
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: SMALL_LINE,
  },
  stat: { flexDirection: 'row', alignItems: 'center', gap: space['3xs'] },
  small: {
    fontFamily: fonts.regular,
    fontSize: u(12),
    lineHeight: SMALL_LINE,
    color: colors.snow,
  },
  creator: { flexDirection: 'row', gap: space['3xs'] },
  by: { color: colors.lavenderLight },
  shrink: { flexShrink: 1 },
  detail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['3xs'],
    padding: space.xs,
  },
  // Figma's `normal` leading for Inter 30 px (36.3); without it Android adds font padding to the row.
  detailText: {
    fontFamily: fonts.regular,
    fontSize: u(15),
    lineHeight: u(18.15),
    includeFontPadding: false,
    color: colors.pearl,
  },
  detailWorld: { maxWidth: u(74) },
  detailWide: { flexShrink: 1, minWidth: 0 },
  detailTextWide: { flexShrink: 1 },
  placeSkeleton: {
    paddingTop: space['14'],
    paddingBottom: space['20'],
    gap: space.md,
  },
  eventSkeleton: {
    paddingTop: space['20'],
    paddingBottom: u(13.25),
    gap: space.sm,
  },
  backInSkeleton: {
    width: u(190),
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['20'],
  },
  grow: { flex: 1 },
  friendSkeleton: { width: u(138), alignItems: 'center', gap: space.md },
  friendLines: { alignSelf: 'stretch', gap: space.md },
  categorySkeleton: { width: u(60), gap: space.xs },
});
