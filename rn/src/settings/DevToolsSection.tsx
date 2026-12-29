import { useState, useSyncExternalStore } from 'react';
import { Keyboard, Pressable, StyleSheet, View } from 'react-native';
import {
  AppText,
  Button,
  Dropdown,
  colors,
  minTouchTarget,
  radius,
  Slider,
  TextField,
  u,
} from '@dcl/ui-native';
import {
  liveAvatarPreview,
  setLiveAvatarPreview,
  subscribeLiveAvatarPreview,
} from '../backpack/stillPreview';
import { StreakDebugAction } from '../core/native';
import { I18nKey, t } from '../i18n';
import { streakDebug } from '../streak/api';
import { streakChanged } from '../streak/store';
import { ImageCacheRow } from './ImageCacheRow';
import { devRealms } from './links';
import { Group, SectionCaption, ToggleRow } from './rows';
import type { SettingsModel } from './useSettings';

/** Walks the login streak without waiting out the days (1.x's Streak Day row). */
const STREAK_ACTIONS: [StreakDebugAction, I18nKey][] = [
  [StreakDebugAction.SimulateJumpIn, 'SETTINGS_STREAK_SIMULATE_JUMP_IN'],
  [StreakDebugAction.AdvanceDay, 'SETTINGS_STREAK_ADVANCE_DAY'],
  [StreakDebugAction.RewindDay, 'SETTINGS_STREAK_REWIND_DAY'],
  [StreakDebugAction.Reset, 'SETTINGS_STREAK_RESET'],
];

/** Only mounted when `env.devTools`; text-heavy. */
export function DevToolsSection({ m }: { m: SettingsModel }) {
  const { values, set, api } = m;
  const [url, setUrl] = useState(values.websocket_url);
  const liveAvatar = useSyncExternalStore(
    subscribeLiveAvatarPreview,
    liveAvatarPreview,
  );
  return (
    <View>
      <SectionCaption title={t('SETTINGS_DEV_TOOLS_CAPS')} />
      <Group>
        <ToggleRow
          label={t('SETTINGS_SCENE_LOGS')}
          value={values.scene_logs}
          onChange={v => set('scene_logs', v)}
        />
        <ToggleRow
          label={t('SETTINGS_RAYCAST_DEBUGGER')}
          value={values.raycast_debugger}
          onChange={v => set('raycast_debugger', v)}
        />
        <ToggleRow
          label={t('SETTINGS_SCENE_PROCESSING')}
          value={values.scene_processing}
          onChange={v => set('scene_processing', v)}
        />
        <ToggleRow
          label={t('SETTINGS_LIVE_AVATAR_PREVIEW')}
          value={liveAvatar}
          onChange={setLiveAvatarPreview}
        />
        <Dropdown
          label={t('SETTINGS_REALM')}
          placeholder={t('SETTINGS_SELECT_ONE')}
          value={values.realm || null}
          options={devRealms().map(r => ({ value: r, label: r }))}
          onChange={v => set('realm', v)}
        />
        <View style={styles.urlRow}>
          <View style={styles.urlField}>
            <TextField
              label={t('SETTINGS_WEBSOCKET_URL')}
              value={url}
              autoCapitalize="none"
              keyboardType="url"
              onChangeText={setUrl}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('SETTINGS_CONNECT')}
            onPress={() => {
              Keyboard.dismiss();
              set('websocket_url', url);
              api.devAction('connect_websocket');
            }}
            style={styles.connect}
          >
            <AppText variant="button" style={styles.connectText}>
              {t('SETTINGS_CONNECT')}
            </AppText>
          </Pressable>
        </View>
        <Slider
          label={t('SETTINGS_PROCESS_TICK_QUOTA')}
          value={values.process_tick_quota}
          onChange={v => set('process_tick_quota', v, false)}
          onChangeEnd={v => set('process_tick_quota', v)}
        />
        <ImageCacheRow />
        <Button
          big
          tone="secondary"
          label={t('SETTINGS_TEST_NOTIFICATIONS')}
          onPress={() => {
            api.devAction('test_notification');
          }}
        />
        {STREAK_ACTIONS.map(([action, label]) => (
          <Button
            key={label}
            big
            tone="secondary"
            label={t(label)}
            onPress={() => {
              streakDebug(action);
              streakChanged();
            }}
          />
        ))}
      </Group>
    </View>
  );
}

const fieldHeight = u(34);
const fieldInset = Math.max(0, (minTouchTarget - fieldHeight) / 2);

const styles = StyleSheet.create({
  urlRow: { flexDirection: 'row', alignItems: 'flex-end', gap: u(8) },
  urlField: { flex: 1, paddingBottom: fieldInset },
  connect: {
    minWidth: u(85),
    minHeight: minTouchTarget,
    justifyContent: 'center',
  },
  connectText: {
    fontSize: u(13),
    lineHeight: fieldHeight,
    textAlign: 'center',
    paddingHorizontal: u(8),
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.ruby,
  },
});
