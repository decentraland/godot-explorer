import { useCallback, useEffect, useState } from 'react';
import type { MenuNotification, NotificationsResult } from '../menu/types';
import {
  dropToast,
  EMPTY_TOASTS,
  ingestToasts,
  TOAST_POLL_MS,
} from './notificationToasts';

/** Polls the notifications while the HUD is mounted and queues the toasts; a guest is not polled. */
export function useNotificationToasts(
  load: () => Promise<NotificationsResult>,
  poll: number = TOAST_POLL_MS,
  now: () => number = Date.now,
): { current: MenuNotification | null; done: (id: string) => void } {
  const [state, setState] = useState(EMPTY_TOASTS);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      if (live) {
        timer = setTimeout(tick, poll);
      }
    };
    const tick = () => {
      load()
        .then(result => {
          if (!live || result.status === 'guest') {
            return;
          }
          if (result.status === 'ok') {
            setState(prev => ingestToasts(prev, result.items, now()));
          }
          next();
        })
        .catch(next);
    };
    tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [load, poll, now]);

  const done = useCallback(
    (id: string) => setState(prev => dropToast(prev, id)),
    [],
  );
  return { current: state.queue[0] ?? null, done };
}
