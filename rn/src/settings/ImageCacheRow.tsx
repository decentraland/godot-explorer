import { useEffect, useState } from 'react';
import { NativeModules } from 'react-native';
import { SettingsRow } from '@dcl/ui-native';
import { t } from '../i18n';

type Stats = {
  diskBytes: number;
  diskCapBytes: number;
  memoryBytes: number;
  memoryCapBytes: number;
  memoryImages: number;
};

const mb = (bytes: number) => (Math.max(0, bytes) / (1024 * 1024)).toFixed(1);

/** Dev Tools: how full the UI image caches are, read every 2 s from the Android host (iOS has no
 * reader, so no row). */
export function ImageCacheRow() {
  const [stats, setStats] = useState<Stats>();
  useEffect(() => {
    const native = NativeModules.DclImageCache as
      | { stats(): Promise<Stats> }
      | undefined;
    if (!native) {
      return undefined;
    }
    let live = true;
    const read = () =>
      native
        .stats()
        .then(next => live && setStats(next))
        .catch(() => undefined);
    read();
    const timer = setInterval(read, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  if (!stats) {
    return null;
  }
  return (
    <SettingsRow
      type="SwitchDescription"
      label={t('SETTINGS_IMAGE_CACHE')}
      description={t('SETTINGS_IMAGE_CACHE_STATS', {
        memory: mb(stats.memoryBytes),
        memoryCap: mb(stats.memoryCapBytes),
        images: stats.memoryImages,
        disk: mb(stats.diskBytes),
        diskCap: mb(stats.diskCapBytes),
      })}
      control={null}
    />
  );
}
