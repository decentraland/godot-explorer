import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { onCoreEvents } from '../core/events';
import { notificationSettings, notificationWallet } from './settings';
import {
  askNotificationPermission,
  registerPush,
  syncDay1Notification,
} from './push';

/** Once the player is signed in: ask for the permission, register, and register again whenever
 * the app comes back (the token can rotate while it was away). The Day 1 welcome follows the same
 * moments, plus the flags landing, signed in or not. */
export function usePushRegistration(signedIn: boolean) {
  const asked = useRef(false);
  const wallet = signedIn ? notificationWallet() : null;
  useEffect(
    () =>
      onCoreEvents({
        flagsLoaded: () => {
          syncDay1Notification().catch(() => {});
        },
      }),
    [],
  );
  useEffect(() => {
    notificationSettings()?.setActiveWallet?.(wallet);
    let generation = 0;
    const register = () => {
      const id = ++generation;
      const owner = notificationWallet();
      notificationSettings()?.setActiveWallet?.(owner);
      if (owner) {
        registerPush(
          () => id === generation && owner === notificationWallet(),
        ).catch(() => {});
        syncDay1Notification().catch(() => {});
      }
    };
    if (!signedIn) {
      return;
    }
    (async () => {
      if (!asked.current) {
        asked.current = true;
        await askNotificationPermission().catch(() => false);
      }
      if (generation === 0) {
        register();
      }
    })();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        register();
      } else {
        generation++;
      }
    });
    return () => {
      generation++;
      sub.remove();
    };
  }, [signedIn, wallet]);
}
