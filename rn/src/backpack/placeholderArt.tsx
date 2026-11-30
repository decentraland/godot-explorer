import type { ReactNode } from 'react';

// iOS and Android: tiles draw the catalyst thumbnail only. The drawings are in the `.web` file, so
// no app bundle has them; `hasNativeCore()` can't gate them, it is false if the core fails to link.

export const itemArt = (_category: string, _name: string): ReactNode =>
  undefined;

export const emoteArt = (_id: string): ReactNode => undefined;
