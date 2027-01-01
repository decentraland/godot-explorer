import { useEffect, useState } from 'react';
import { useAvatar } from '../backpack/useAvatar';
import { avatarOf, resolveEquipment } from './equippedOf';
import type { EquippedItem } from './types';

export function useEquipped(address?: string) {
  const avatar = useAvatar();
  const source = address ?? avatar;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    source: typeof source;
    items: EquippedItem[];
    partial: boolean;
  }>();

  useEffect(() => {
    if (!source) {
      setResult(undefined);
      return;
    }
    let live = true;
    const load = async () =>
      resolveEquipment(
        typeof source === 'string' ? await avatarOf(source) : source,
      );
    load().then(
      data => live && setResult({ source, ...data }),
      () => live && setResult({ source, items: [], partial: true }),
    );
    return () => {
      live = false;
    };
  }, [source, attempt]);

  const current = result?.source === source ? result : undefined;
  return {
    items: current?.items ?? [],
    retry: current?.partial ? () => setAttempt(n => n + 1) : undefined,
  };
}
