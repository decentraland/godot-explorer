import { useSyncExternalStore } from 'react';

/** Menus are portrait-locked; a scene is landscape-locked until the player flips the chat. */
export type Orientation = 'portrait' | 'landscape';

/** Locks the screen. A no-op where the native module is absent (tests, Expo Go). */
export function setOrientation(mode: Orientation): void {
  try {
    const locker = require('react-native-orientation-locker').default;
    if (mode === 'landscape') {
      locker.lockToLandscape();
    } else {
      locker.lockToPortrait();
    }
  } catch {
    // No orientation module in this build.
  }
}

let world: Orientation = 'landscape';
const listeners = new Set<() => void>();

/** How the player holds the world: landscape, or portrait after the chat's flip button. */
export const worldOrientation = (): Orientation => world;

/** Sets the world's orientation and locks the screen to it. */
export function setWorldOrientation(mode: Orientation): void {
  setOrientation(mode);
  if (mode !== world) {
    world = mode;
    listeners.forEach(listener => listener());
  }
}

export function useWorldOrientation(): Orientation {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => world,
  );
}
