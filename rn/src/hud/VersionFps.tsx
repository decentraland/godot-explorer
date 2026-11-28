import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText, u } from '@dcl/ui-native';
import { core } from '../core';
import { onCoreEvents } from '../core/events';

/** Production builds report a plain `x.y.z`; every other build carries more after a `-`. */
export const showsVersion = (version: string): boolean => version.includes('-');

/** Outside production, the build's version and frame rate at the bottom of the world. */
export function VersionFps() {
  const [version, setVersion] = useState('');
  const [fps, setFps] = useState<number | null>(null);
  useEffect(() => {
    try {
      setVersion(core().version());
    } catch {
      // The engine registers the build a moment after the core; the label stays empty until then.
    }
    return onCoreEvents({ hud: snapshot => setFps(Math.round(snapshot.fps)) });
  }, []);
  if (!showsVersion(version)) {
    return null;
  }
  const line = fps !== null ? `${version} - ${fps} FPS` : version;
  return (
    <View style={styles.root} pointerEvents="none">
      <AppText style={styles.text}>{line}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    bottom: u(4),
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  text: {
    fontSize: u(8),
    color: 'rgba(255,255,255,0.7)',
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowRadius: 2,
  },
});
