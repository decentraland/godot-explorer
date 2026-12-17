import { useEffect } from 'react';
import { loadProfile, useProfile } from './store';

/** The signed-in user's face snapshot, for the navbars; '' while loading, for a guest or on error. */
export function useOwnPicture(): string {
  const { status, profile } = useProfile();
  useEffect(() => {
    if (status === 'loading') {
      loadProfile();
    }
  }, [status]);
  return profile?.faceUrl ?? '';
}
