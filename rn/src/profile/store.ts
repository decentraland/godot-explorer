import { useSyncExternalStore } from 'react';
import { getProfileApi } from './api';
import type { Profile, ProfileDeployPayload } from './types';

export type ProfileState =
  | { status: 'loading'; profile: null }
  | { status: 'ready'; profile: Profile }
  | { status: 'error'; profile: null };

const LOADING: ProfileState = { status: 'loading', profile: null };
let state: ProfileState = LOADING;
let revision = 0;
const listeners = new Set<() => void>();

const publish = (next: ProfileState) => {
  state = next;
  listeners.forEach(listener => listener());
};

export function clearProfile(): void {
  revision++;
  publish(LOADING);
}

export async function loadProfile(): Promise<void> {
  const request = ++revision;
  publish(LOADING);
  try {
    const profile = await getProfileApi().getProfile();
    if (request === revision) publish({ status: 'ready', profile });
  } catch {
    if (request === revision) publish({ status: 'error', profile: null });
  }
}

/** Shows the patch at once and rolls back to the stored profile if the deploy fails. */
export async function saveProfile(
  patch: ProfileDeployPayload,
): Promise<boolean> {
  const before = state;
  if (before.status !== 'ready') {
    return false;
  }
  const request = ++revision;
  publish({ status: 'ready', profile: { ...before.profile, ...patch } });
  try {
    const profile = await getProfileApi().deployProfile(patch);
    if (request === revision) publish({ status: 'ready', profile });
    return true;
  } catch {
    if (request === revision) publish(before);
    return false;
  }
}

/** The engine rendered the owner's face (ADR-290 keeps snapshots out of the deployment); an
 * undefined face clears it, for a signed-out shell that must not show the last account's. */
export function setProfileFace(uri: string | undefined): void {
  if (state.status !== 'ready' || state.profile.faceUrl === uri) {
    return;
  }
  publish({ status: 'ready', profile: { ...state.profile, faceUrl: uri } });
}

export const getProfileState = (): ProfileState => state;

export function useProfile(): ProfileState {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export function resetProfileStore(): void {
  revision++;
  state = LOADING;
  listeners.clear();
}
