import { Linking, StyleSheet } from 'react-native';
import { Notification, u, useToast } from '@dcl/ui-native';
import { t } from '../i18n';
import { useNotificationSettings } from '../notifications/useNotificationSettings';
import { Group, SectionCaption, ToggleRow } from './rows';

const rows = [
  ['master', 'NOTIF_ALL'],
  ['top_events', 'NOTIF_TOP_EVENTS'],
  ['scene_reminders', 'NOTIF_SCENE_REMINDERS'],
  ['social', 'NOTIF_SOCIAL'],
] as const;

export function NotificationsSection() {
  const toast = useToast();
  const { snapshot, change, failed, refresh } = useNotificationSettings();
  const denied = snapshot?.granted === false;
  const openSettings = () => {
    Linking.openSettings().catch(() =>
      toast(t('NOTIF_SETTINGS_FAILED'), { icon: 'warning' }),
    );
  };

  return (
    <>
      {(denied || failed) && (
        <Notification
          style={styles.banner}
          title={t(failed ? 'NOTIF_LOAD_FAILED' : 'NOTIF_DISABLED')}
          body={failed ? '' : t('NOTIF_ENABLE_BODY')}
          actionLabel={t(failed ? 'MENU_RETRY' : 'NOTIF_ENABLE')}
          onAction={failed ? refresh : openSettings}
        />
      )}
      <SectionCaption
        title={t('SETTINGS_NOTIFICATIONS').toUpperCase()}
        gap={19}
      />
      <Group gap={23}>
        {rows.map(([category, label]) => (
          <ToggleRow
            key={category}
            label={t(label)}
            value={!!snapshot?.granted && snapshot.values[category]}
            disabled={
              !snapshot?.granted ||
              (category !== 'master' && !snapshot.values.master)
            }
            onChange={value => change(category, value)}
          />
        ))}
      </Group>
    </>
  );
}

const styles = StyleSheet.create({
  banner: { marginBottom: u(40) },
});
