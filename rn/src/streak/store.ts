import { useSyncExternalStore } from 'react';
import type { StreakModal } from '../core/native';

/** One opening of the modal; `claim` starts claiming at once (a guest back from adding an email). */
export type StreakOpening = { id: number; modal: StreakModal; claim: boolean };

let open: StreakOpening | null = null;
let opened = 0;
/** Discover was landed on and has not asked for its modal yet. */
let landed = false;
/** Bumped whenever the streak may have changed, so the widget reads it again. */
let version = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function openStreak(modal: StreakModal, claim = false): void {
  open = { id: ++opened, modal, claim };
  notify();
}

export function closeStreak(): void {
  open = null;
  streakChanged();
}

export function streakChanged(): void {
  version += 1;
  notify();
}

export function streakLanded(): void {
  landed = true;
  notify();
}

export function takeLanding(): void {
  landed = false;
  notify();
}

export const isStreakOpen = (): boolean => open !== null;

export const useStreakLanded = (): boolean =>
  useSyncExternalStore(subscribe, () => landed);

export const useStreakOpen = (): StreakOpening | null =>
  useSyncExternalStore(subscribe, () => open);

export const useStreakVersion = (): number =>
  useSyncExternalStore(subscribe, () => version);
