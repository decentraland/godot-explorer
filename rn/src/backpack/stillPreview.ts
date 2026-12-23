import { useSyncExternalStore } from 'react';
import { hasGodotSurface } from 'dcl-godot-surface';
import { hasNativeCore } from '../core/hasNativeCore';

/** Dev Tools can switch back to snapshots for hosts without an embedded render view. */
let live = hasGodotSurface();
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
