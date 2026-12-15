import { ScrollView, StyleSheet, View } from 'react-native';
import {
  EmptyState,
  Header,
  NOTIFICATION_ROW_HEIGHT,
  radius,
  Skeleton,
  space,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { NotificationCard } from './NotificationCard';
import { unreadCount } from './notifications';
import type { NotificationsResult } from './types';
import type { Loaded } from './useLoad';

export type NotificationsPanelProps = {
  result: Loaded<NotificationsResult>;
  now: number;
  onOpen: (id: string) => void;
  onReadAll: () => void;
  onRetry: () => void;
};

export function NotificationsPanel({
  result,
  now,
  onOpen,
  onReadAll,
  onRetry,
}: NotificationsPanelProps) {
  const items =
    result.status === 'ready' && result.data.status === 'ok'
      ? result.data.items
      : [];

  const body = () => {
    if (result.status === 'loading') {
      return (
        <View style={styles.list}>
          {[0, 1, 2].map(i => (
            <Skeleton
              key={i}
              width="100%"
              height={NOTIFICATION_ROW_HEIGHT}
              radius={radius.xl}
            />
          ))}
        </View>
      );
    }
    if (result.status === 'error' || result.data.status === 'error') {
      return (
        <View style={styles.state}>
          <EmptyState
            size="sm"
            icon="wifiOff"
            title={t('MENU_NOTIFICATIONS_ERROR')}
            body={t('MENU_NOTIFICATIONS_ERROR_BODY')}
            actionLabel={t('MENU_RETRY')}
            onAction={onRetry}
          />
        </View>
      );
    }
    if (result.data.status === 'guest') {
      return (
        <View style={styles.state}>
          <EmptyState
            size="sm"
            icon="navAlerts"
            title={t('NOTIFICATIONS_SIGN_IN_TO_GET_NOTIFICATIONS')}
          />
        </View>
      );
    }
    if (items.length === 0) {
      return (
        <View style={styles.state}>
          <EmptyState
            size="sm"
            icon="navAlerts"
            title={t('NOTIFICATIONS_NO_NOTIFICATIONS_YET')}
            body={t('NOTIFICATIONS_CHECK_BACK_LATER_FOR_UPDATES')}
          />
        </View>
      );
    }
    return (
      <ScrollView
        showsVerticalScrollIndicator={false}
        removeClippedSubviews={false}
        contentContainerStyle={styles.list}
      >
        {items.map(item => (
          <NotificationCard
            key={item.id}
            item={item}
            now={now}
            onPress={() => onOpen(item.id)}
          />
        ))}
      </ScrollView>
    );
  };

  return (
    <View style={styles.root}>
      <Header
        landscape
        title={t('MENU_NOTIFICATIONS')}
        action={{
          label: t('NOTIFICATIONS_READ_ALL'),
          onPress: onReadAll,
          disabled: unreadCount(items) === 0,
          small: true,
        }}
      />
      {body()}
    </View>
  );
}

const styles = StyleSheet.create({
  // Figma `Menu/Drawer` panel: the header stays put and the list scrolls under it.
  root: {
    flex: 1,
    gap: space.xl,
    paddingTop: space.xl,
    paddingHorizontal: space['2xl'],
  },
  list: { gap: space.md, paddingBottom: space['2xl'] },
  state: { flex: 1, justifyContent: 'center' },
});
