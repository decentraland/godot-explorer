import { useEffect } from 'react';
import { useFacePicture } from './facePicture';
import { loadProfile, useProfile } from './store';

/** The signed-in user's face snapshot, for the navbars; '' while loading, for a guest or on error. */
export function useOwnPicture(): string {
  const { status, profile } = useProfile();
  useEffect(() => {
    if (status === 'loading') {
      loadProfile();
    }
  }, [status]);
  return useFacePicture() ?? profile?.faceUrl ?? '';
}
