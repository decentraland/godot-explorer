import { NotificationRow } from '@dcl/ui-native';
import { notificationView, relativeTime } from './notifications';
import type { MenuNotification } from './types';

export function NotificationCard({
  item,
  now,
  inGame,
  onPress,
}: {
  item: MenuNotification;
  now: number;
  /** The HUD toast's `State=InGame`. */
  inGame?: boolean;
  onPress: () => void;
}) {
  const view = notificationView(item);
  return (
    <NotificationRow
      kind={view.kind === 'other' ? undefined : view.kind}
      image={item.image}
      avatarColor={item.avatarColor}
      title={view.title}
      body={view.body}
      date={relativeTime(item.timestamp, now)}
      read={item.read}
      inGame={inGame}
      onPress={onPress}
    />
  );
}
