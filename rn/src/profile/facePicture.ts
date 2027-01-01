import { useSyncExternalStore } from 'react';

/** The owner's face as the engine rendered it (ADR-290: deployments carry no snapshots). */
let ownFace: string | undefined;
const subscribers = new Set<() => void>();

export function setFacePicture(uri: string | undefined) {
  const next = uri || undefined;
  if (next === ownFace) {
    return;
  }
  ownFace = next;
  subscribers.forEach(notify => notify());
}

export function getFacePicture(): string | undefined {
  return ownFace;
}

function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => {
    subscribers.delete(notify);
  };
}

/** The owner's rendered face, or undefined until the engine has one. */
export function useFacePicture(): string | undefined {
  return useSyncExternalStore(subscribe, getFacePicture);
}

export function resetFacePictureForTests() {
  ownFace = undefined;
  subscribers.clear();
}
