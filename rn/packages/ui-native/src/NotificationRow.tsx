import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { ImageNotFound } from './ImageNotFound';
import { ItemCard } from './ItemCard';
import { ProfilePicture } from './ProfilePicture';
import { Skeleton } from './Skeleton';
import { color, colors, radius, rarityColors, space } from './tokens';
import { u } from './scale';

export type NotificationKind = 'player' | 'event' | 'item';

/** The thumbnail, in design units (80 px). */
const THUMB = 40;
/** `Cards-Wearables` is drawn at 96 dp; the row scales the whole card down. */
const CARD = 96;
/** `Image Not Found`'s glyph is 24.5% of its box. */
const MISSING_ICON = THUMB * 0.245;
/** A titled row with a one-line body, in design units: 133 px (22 + title 34 + 6 + body 27 + 4 + date 18 + 22). */
const ROW_HEIGHT = 66.5;
/** `State=InGame` is fixed at 500 px wide. */
const IN_GAME_WIDTH = 250;

const TITLE_COLOR: Record<NotificationKind, string> = {
  player: colors.periwinkle,
  event: rarityColors.rare.light,
  item: colors.lavenderLight,
};

/** Notifications panel row: an 80 px thumbnail (the player's avatar, the event image or the item
 * card), title in the kind's colour, body and date. `read` is Figma's `State=Old` (70% opacity); no
 * `title` is NoTitle. A missing `image` shows `Image Not Found` (the avatar keeps its backdrop).
 * `inGame` is `State=InGame`, the HUD toast: a solid Deep Plum card 500 px wide.
 * Pressed has no Figma variant: it takes `surface/overlay-pressed`, as the secondary buttons do; the
 * solid in-game card dims instead, as the other cards do.
 * Figma Notifications: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1090-6609
 */
export function NotificationRow({
  kind = 'player',
  image,
  avatarColor = colors.periwinkle,
  title,
  body,
  date,
  read = false,
  inGame = false,
  onPress,
}: {
  kind?: NotificationKind;
  image?: string;
  /** The backdrop behind the player's avatar. */
  avatarColor?: string;
  title?: string;
  body: string;
  date: string;
  read?: boolean;
  inGame?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [
        styles.card,
        read && styles.read,
        inGame && styles.inGame,
        pressed && (inGame ? styles.inGamePressed : styles.pressed),
      ]}
    >
      <View
        style={styles.thumb}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <Thumbnail kind={kind} image={image} avatarColor={avatarColor} />
      </View>
      <View style={styles.text}>
        <View style={styles.copy}>
          {title !== undefined && (
            <AppText
              variant="B2"
              style={{ color: TITLE_COLOR[kind] }}
              numberOfLines={1}
            >
              {title}
            </AppText>
          )}
          <AppText variant="Caption2" style={styles.body} numberOfLines={2}>
            {body}
          </AppText>
        </View>
        <AppText style={styles.date}>{date}</AppText>
      </View>
    </Pressable>
  );
}

/** Loading placeholder with the height and corner of a titled `NotificationRow` (no Figma variant). */
export function NotificationRowSkeleton() {
  return (
    <View style={styles.skeleton}>
      <Skeleton width="100%" height={ROW_HEIGHT} radius={0} />
    </View>
  );
}

/** Figma's per-kind thumbnail: the item card, the event image with its rim, or the avatar. */
function Thumbnail({
  kind,
  image,
  avatarColor,
}: {
  kind: NotificationKind;
  image?: string;
  avatarColor: string;
}) {
  if (kind === 'item') {
    return (
      <ItemCard
        thumbnail={image}
        art={<ImageNotFound iconSize={MISSING_ICON} />}
        scale={THUMB / CARD}
        style={styles.item}
      />
    );
  }
  if (kind === 'event') {
    return (
      <View style={styles.event}>
        <ProfilePicture
          uri={image}
          size={THUMB}
          radius={0}
          fallback={
            <ImageNotFound
              iconSize={MISSING_ICON}
              style={StyleSheet.absoluteFill}
            />
          }
        />
        <View style={styles.rim} />
      </View>
    );
  }
  return <ProfilePicture uri={image} size={THUMB} backdrop={avatarColor} />;
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    padding: u(11),
    borderRadius: radius.xl,
    backgroundColor: color.surface.overlay,
  },
  read: { opacity: 0.7 },
  pressed: { backgroundColor: color.surface['overlay-pressed'] },
  inGame: { width: u(IN_GAME_WIDTH), backgroundColor: colors.deepPlum },
  inGamePressed: { opacity: 0.85 },
  thumb: { width: u(THUMB), height: u(THUMB) },
  item: { width: u(THUMB) },
  event: { borderRadius: radius.sm, overflow: 'hidden' },
  rim: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.sm,
    borderWidth: u(0.3),
    borderColor: colors.lavenderLight,
  },
  text: { flex: 1, gap: space['3xs'] },
  copy: { gap: space['2xs'] },
  body: { color: color.text.primary },
  date: { fontSize: u(7.5), lineHeight: u(9), color: colors.silver },
  skeleton: { borderRadius: radius.xl, overflow: 'hidden' },
});
