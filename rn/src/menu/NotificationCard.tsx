import { StyleSheet, View } from 'react-native';
import {
  colors,
  ImageNotFound,
  ItemCard,
  NotificationRow,
  ProfilePicture,
  radius,
  u,
} from '@dcl/ui-native';
import {
  NotificationView,
  notificationView,
  relativeTime,
} from './notifications';
import type { MenuNotification } from './types';

/** The row's thumbnail, in design units (80 px). */
const THUMB = 40;
/** The event image's corner: `radius.sm` (8 px), in the design units `ProfilePicture` takes. */
const EVENT_RADIUS = 4;
/** `Cards-Wearables` is drawn at 96 dp; the row scales the whole instance down. */
const CARD = 96;
/** `Image Not Found`'s glyph is 24.5% of its box. */
const MISSING_ICON = THUMB * 0.245;

export function NotificationCard({
  item,
  now,
  onPress,
}: {
  item: MenuNotification;
  now: number;
  onPress: () => void;
}) {
  const view = notificationView(item);
  return (
    <NotificationRow
      thumbnail={<Thumbnail item={item} kind={view.kind} />}
      kind={view.kind === 'other' ? undefined : view.kind}
      title={view.title}
      body={view.body}
      date={relativeTime(item.timestamp, now)}
      read={item.read}
      onPress={onPress}
    />
  );
}

/** Figma's per-type thumbnail: the item card, the event image with its rim, or the person's avatar. */
function Thumbnail({
  item,
  kind,
}: {
  item: MenuNotification;
  kind: NotificationView['kind'];
}) {
  if (kind === 'item') {
    return (
      <ItemCard
        thumbnail={item.image || undefined}
        art={<ImageNotFound iconSize={MISSING_ICON} />}
        scale={THUMB / CARD}
        style={styles.item}
      />
    );
  }
  if (kind === 'event') {
    return (
      <View>
        <ProfilePicture
          uri={item.image || undefined}
          size={THUMB}
          radius={EVENT_RADIUS}
          fallback={<ImageNotFound iconSize={MISSING_ICON} />}
        />
        <View style={styles.rim} />
      </View>
    );
  }
  return (
    <ProfilePicture
      uri={item.image || undefined}
      size={THUMB}
      backdrop={item.avatarColor ?? colors.periwinkle}
    />
  );
}

const styles = StyleSheet.create({
  item: { width: u(THUMB) },
  rim: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.sm,
    borderWidth: u(0.3),
    borderColor: colors.lavenderLight,
  },
});
