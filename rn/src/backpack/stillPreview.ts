import { useSyncExternalStore } from 'react';
import { hasNativeCore } from '../core/hasNativeCore';

/** Dev Tools: the Backpack draws the live 3D avatar instead of images of it (#3497). Not saved:
 * the live view is the workaround's way back while its bugs are fixed. */
let live = false;
const listeners = new Set<() => void>();

export function liveAvatarPreview(): boolean {
  return live;
}

export function setLiveAvatarPreview(on: boolean) {
  if (live !== on) {
    live = on;
    listeners.forEach(listener => listener());
  }
}

export function subscribeLiveAvatarPreview(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True when the Backpack shows images of the avatar instead of the live view. Builds without the
 * engine have no one to draw them, so they keep the empty window. */
export function useStillAvatarPreview(): boolean {
  const liveView = useSyncExternalStore(
    subscribeLiveAvatarPreview,
    liveAvatarPreview,
  );
  return hasNativeCore() && !liveView;
}
