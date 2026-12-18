import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useToast } from '@dcl/ui-native';
import { trackEvent } from '../analytics';
import { onCoreEvents } from '../core/events';
import { t } from '../i18n';
import {
  Category,
  notificationSettings,
  notificationWallet,
  Preferences,
  readPreferences,
} from './settings';

type Snapshot = {
  wallet: string;
  granted: boolean;
  values: Preferences;
};

export function useNotificationSettings() {
  const toast = useToast();
  const native = notificationSettings();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  // Only the current read, rendered snapshot or save can publish a result.
  const live = useRef<Snapshot | symbol | null>(null);

  const clear = useCallback(() => {
    live.current = null;
    setSnapshot(undefined);
    setFailed(false);
  }, []);

  const refresh = useCallback(async () => {
    clear();
    const wallet = notificationWallet();
    if (!wallet) {
      return;
    }
    if (!native) {
      setFailed(true);
      return;
    }
    const id = Symbol();
    live.current = id;
    try {
      const [granted, values] = await Promise.all([
        native.hasPermission(),
        readPreferences(native, wallet),
      ]);
      if (id === live.current && wallet === notificationWallet()) {
        live.current = { wallet, granted, values };
        setSnapshot(live.current);
      }
    } catch {
      if (id === live.current) {
        setFailed(true);
      }
    }
  }, [clear, native]);

  useEffect(() => {
    let active = true;
    refresh();
    const off = onCoreEvents({
      stateChanged: state => {
        if (!active || state.tag === 'SignedOut') {
          clear();
        } else {
          refresh();
        }
      },
    });
    const sub = AppState.addEventListener('change', state => {
      active = state === 'active';
      if (active) {
        refresh();
      } else {
        clear();
      }
    });
    return () => {
      live.current = null;
      off();
      sub.remove();
    };
  }, [clear, refresh]);

  const change = async (category: Category, value: boolean) => {
    if (
      !native ||
      !snapshot?.granted ||
      live.current !== snapshot ||
      snapshot.wallet !== notificationWallet() ||
      (category !== 'master' && !snapshot.values.master) ||
      snapshot.values[category] === value
    ) {
      return;
    }
    const { wallet, values } = snapshot;
    const next = { ...values, [category]: value };
    const id = Symbol();
    live.current = id;
    try {
      await native.savePreferences(wallet, JSON.stringify(next));
    } catch {
      if (id === live.current && wallet === notificationWallet()) {
        live.current = snapshot;
        toast(t('SETTINGS_SAVE_FAILED'), { icon: 'warning' });
      }
      return;
    }
    if (wallet !== notificationWallet()) {
      return;
    }
    if (id === live.current) {
      live.current = { ...snapshot, values: next };
      setSnapshot(live.current);
    }
    trackEvent('NOTIFICATION_SETTING_CHANGED', { category, value });
  };

  return { snapshot, change, failed, refresh };
}
