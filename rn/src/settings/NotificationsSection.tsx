import { Linking, StyleSheet, View } from 'react-native';
import {
  AppText,
  colors,
  Notification,
  space,
  u,
  useToast,
} from '@dcl/ui-native';
import { t } from '../i18n';
import type { Category, Preferences } from '../notifications/settings';
import { useNotificationSettings } from '../notifications/useNotificationSettings';
import { Group, ToggleRow } from './rows';

// The local preference and analytics keys are independent of the display copy.
const rows = [
  ['master', 'NOTIF_ALL'],
  ['top_events', 'NOTIF_PLACES'],
  ['scene_reminders', 'NOTIF_EVENTS_REMINDER'],
  ['social', 'NOTIF_SOCIAL'],
] as const;

export function NotificationsSection() {
  const toast = useToast();
  const { snapshot, change, failed, refresh } = useNotificationSettings();
  const openSettings = () => {
    Linking.openSettings().catch(() =>
      toast(t('NOTIF_SETTINGS_FAILED'), { icon: 'warning' }),
    );
  };
  return (
    <NotificationPanel
      granted={snapshot?.granted}
      values={snapshot?.values}
      change={change}
      failed={failed}
      onAction={failed ? refresh : openSettings}
    />
  );
}

export function NotificationPanel({
  granted,
  values,
  change,
  failed,
  onAction,
}: {
  granted?: boolean;
  values?: Preferences;
  change: (category: Category, value: boolean) => void;
  failed?: boolean;
  onAction: () => void;
}) {
  return (
    <>
      {(granted === false || failed) && (
        <Notification
          compactAction
          style={styles.banner}
          title={t(failed ? 'NOTIF_LOAD_FAILED' : 'NOTIF_DISABLED')}
          body={failed ? '' : t('NOTIF_ENABLE_BODY')}
          actionLabel={t(failed ? 'MENU_RETRY' : 'NOTIF_ENABLE')}
          onAction={onAction}
        />
      )}
      <View style={styles.caption}>
        <AppText variant="Title/Section Caps" style={styles.captionText}>
          {t('SETTINGS_NOTIFICATIONS')}
        </AppText>
      </View>
      <Group gap={23}>
        {rows.map(([category, label]) => {
          const disabled =
            !granted || (category !== 'master' && !values?.master);
          return (
            <ToggleRow
              key={category}
              label={t(label)}
              value={!!granted && !!values?.[category]}
              disabled={disabled}
              dimmed={disabled && granted !== false}
              onChange={value => change(category, value)}
            />
          );
        })}
      </Group>
    </>
  );
}

const styles = StyleSheet.create({
  // Figma's inside stroke does not add to the content padding.
  banner: {
    marginBottom: u(37),
    paddingTop: space['20'] - u(0.5),
    paddingBottom: space.lg - u(0.5),
    paddingHorizontal: space['26'] - u(0.5),
  },
  caption: {
    paddingTop: space.xs,
    paddingBottom: space.sm - u(0.5),
    borderBottomColor: colors.lavenderLight,
    borderBottomWidth: u(0.5),
    marginBottom: u(18.5),
  },
  captionText: { color: colors.lavenderLight },
});
