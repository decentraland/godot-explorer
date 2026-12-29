import { useSyncExternalStore } from 'react';
import { setMenuOpen } from '../hud/hudSignals';
import { notificationTarget } from './notifications';
import type { SocialTab } from './social';
import type { MenuNotification } from './types';

/** Rail items; the last two leave the drawer for fullscreen pages. */
export type MenuSection =
  | 'discover'
  | 'social'
  | 'notifications'
  | 'backpack'
  | 'settings';

export type DrawerState = {
  open: boolean;
  section: MenuSection;
  /** Unset opens the Social panel on its default tab. */
  socialTab?: SocialTab;
  /** A notification opened from outside the drawer (the HUD toast), for the drawer to act on. */
  pending?: MenuNotification;
};

const INITIAL: DrawerState = {
  open: false,
  section: 'discover',
};

let state: DrawerState = INITIAL;
const listeners = new Set<() => void>();

function set(next: DrawerState) {
  const toggled = next.open !== state.open;
  state = next;
  listeners.forEach(listener => listener());
  if (toggled) {
    setMenuOpen(next.open);
  }
}

/** The HUD avatar button calls this: the menu always opens on Discover, as 1.x did. */
export function openMenu(section: MenuSection = 'discover'): void {
  set({ open: true, section, socialTab: undefined });
}

/** The HUD toast's tap: the menu opens where the notification leads (Social on its tab, else the
 * bell), and the drawer then handles it as a tap on its row. */
export function openNotification(notification: MenuNotification): void {
  const target = notificationTarget(notification);
  set(
    target && 'section' in target && target.section === 'social'
      ? {
          open: true,
          section: 'social',
          socialTab: target.tab,
          pending: notification,
        }
      : {
          open: true,
          section: 'notifications',
          pending: notification,
        },
  );
}

/** The drawer took the pending notification. */
export function clearPending(): void {
  if (state.pending) {
    set({ ...state, pending: undefined });
  }
}

export function closeMenu(): void {
  if (state.open) {
    set({ ...state, open: false, pending: undefined });
  }
}

/** `socialTab` picks the Social tab the panel opens on. */
export function selectSection(
  section: MenuSection,
  socialTab: SocialTab | undefined = state.socialTab,
): void {
  set({ ...state, section, socialTab });
}

export function useDrawerState(): DrawerState {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export function resetDrawerForTests(): void {
  state = INITIAL;
  listeners.clear();
  setMenuOpen(false);
}

type Rect = { left: number; top: number; right: number; bottom: number };
export type Zone = { left: number; top: number; width: number; height: number };

/**
 * Taps outside the panel close the drawer, except over the gamepad, which stays live.
 * `pad` is the gamepad's bounding box, `panel` the drawer's.
 */
export function closeZones(
  screen: { width: number; height: number },
  panel: Rect,
  pad: Rect,
): Zone[] {
  const zone = (left: number, top: number, right: number, bottom: number) => ({
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  });
  const padLeft = Math.max(pad.left, panel.right);
  return [
    zone(0, 0, panel.left, screen.height),
    zone(panel.left, 0, panel.right, panel.top),
    zone(panel.left, panel.bottom, panel.right, screen.height),
    zone(panel.right, 0, padLeft, screen.height),
    zone(padLeft, 0, screen.width, pad.top),
  ].filter(z => z.width > 0 && z.height > 0);
}
