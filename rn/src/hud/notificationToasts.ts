import type { MenuNotification } from '../menu/types';

/** 1.x's `NotificationsManager` timings. */
export const TOAST_POLL_MS = 30_000;
export const TOAST_MAX_AGE_MS = 5 * 60_000;
export const TOAST_SHOW_MS = 5_000;

export type ToastQueue = {
  seen: ReadonlySet<string>;
  queue: MenuNotification[];
};

export const EMPTY_TOASTS: ToastQueue = { seen: new Set(), queue: [] };

/** A notification raises one toast, the first time it arrives unread and under five minutes old.
 * A queued one read meanwhile (in the panel, on another device) is dropped. */
export function ingestToasts(
  state: ToastQueue,
  items: MenuNotification[],
  now: number,
): ToastQueue {
  const read = new Set(items.filter(n => n.read).map(n => n.id));
  const fresh = items
    .filter(n => !state.seen.has(n.id))
    .sort((a, b) => a.timestamp - b.timestamp);
  if (!fresh.length && !state.queue.some(n => read.has(n.id))) {
    return state;
  }
  const seen = new Set(state.seen);
  fresh.forEach(n => seen.add(n.id));
  const queued = fresh.filter(
    n => !n.read && n.timestamp > now - TOAST_MAX_AGE_MS,
  );
  return {
    seen,
    queue: [...state.queue.filter(n => !read.has(n.id)), ...queued],
  };
}

/** The toast `id` left the screen: the next one comes up. */
export function dropToast(state: ToastQueue, id: string): ToastQueue {
  return state.queue.some(n => n.id === id)
    ? { ...state, queue: state.queue.filter(n => n.id !== id) }
    : state;
}
