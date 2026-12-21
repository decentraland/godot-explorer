import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRemoteImage } from '@dcl/ui-native';
import { core } from '../core';
import { useSeasonalSkin } from './seasonalSkin';

let loaded = false;

/** The season's image over the Discover background and under its content, whole and centred on the
 * full screen (behind the navbar too). A failed load leaves Discover as it is and is tried again on
 * a later open, up to the core's attempt cap. */
export function SeasonalOverlay() {
  const skin = useSeasonalSkin();
  const [show, setShow] = useState(false);
  const url = skin?.overlayUrl;
  useEffect(() => {
    setShow(
      url !== undefined && (loaded || core().seasonalSkinTakeFetchAttempt()),
    );
  }, [url]);
  if (!url || !show) {
    return null;
  }
  return <Overlay url={url} onFailed={() => setShow(false)} />;
}

function Overlay({ url, onFailed }: { url: string; onFailed: () => void }) {
  const { status, image } = useRemoteImage({
    uri: url,
    style: StyleSheet.absoluteFill,
    resizeMode: 'contain',
  });
  useEffect(() => {
    if (status === 'loaded') {
      loaded = true;
    } else if (status === 'failed') {
      onFailed();
    }
  }, [status, onFailed]);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {image}
    </View>
  );
}
