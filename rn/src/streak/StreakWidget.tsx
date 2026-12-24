import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { Button, space, StreakPanel, u } from '@dcl/ui-native';
import { trackClick, trackScreen } from '../analytics';
import { SIDE } from '../discover/gutter';
import { t } from '../i18n';
import { useStreakApi } from './api';
import { streakDays } from './copy';
import {
  openStreak,
  streakLanded,
  takeLanding,
  useStreakVersion,
} from './store';

const SCREEN = 'LOGIN_STREAK_WIDGET_SHOW';

/**
 * The streak row on Discover, under the banners; a reward waiting adds the claim button. Either opens
 * the modal. Each landing lets the host show the day's modal; `active` is off where Discover is only
 * drawn behind another flow.
 */
export function StreakWidget({
  active,
  visit,
}: {
  active: boolean;
  /** Changes when the player comes back to Discover: the row is read again. */
  visit: number;
}) {
  const api = useStreakApi();
  const version = useStreakVersion();
  const [view, setView] = useState(() => api.view());
  useEffect(() => setView(api.view()), [api, version, visit]);
  // The day may have turned while the app was in the background: the row moves on, but the
  // reminder waits for the next Discover visit rather than popping a modal over a resumed app.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setView(api.view());
      }
    });
    return () => subscription.remove();
  }, [api]);
  const visible = view?.visible ?? false;
  useEffect(() => {
    if (active && visible) {
      trackScreen(SCREEN);
    }
  }, [active, visible, visit]);
  useEffect(() => {
    if (active) {
      streakLanded();
      // A landing nobody took must not open the modal over whatever comes next.
      return takeLanding;
    }
  }, [active, visit]);
  if (!view || !visible) {
    return null;
  }
  const show = (button: string) => {
    trackClick(button, SCREEN);
    const modal = api.modal();
    if (modal) {
      openStreak(modal);
    }
  };
  return (
    <View style={styles.widget}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('STREAK_WIDGET_LABEL')}
        onPress={() => show('STREAK_DAY_ROW')}
      >
        <StreakPanel
          days={streakDays(view.days)}
          state={view.completed ? 'completed' : 'default'}
        />
      </Pressable>
      {view.claimable.length > 0 ? (
        <Button
          fullWidth
          tone="claim"
          label={t(
            view.claimable.length > 1 ? 'STREAK_CLAIM_REWARDS' : 'STREAK_CLAIM',
          )}
          onPress={() => show('CLAIM')}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  widget: {
    marginTop: space['40'],
    paddingHorizontal: space['2xl'] + u(SIDE),
    gap: space.xl,
    alignItems: 'center',
  },
});
