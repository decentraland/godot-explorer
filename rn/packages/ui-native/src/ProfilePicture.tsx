import { ReactNode, useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Skeleton } from './Skeleton';
import { colors } from './tokens';
import { u } from './scale';

/** A person's picture clipped to a circle (or `radius`), on an optional backdrop and border. It is a
 * skeleton until the picture loads, and shows `fallback` (an initial, a silhouette) when there is
 * none or it fails. The backdrop appears together with the picture; other frames are the
 * consumer's. `size` and `radius` are in design units, like `Icon`.
 */
export function ProfilePicture({
  uri,
  size,
  backdrop,
  radius,
  fallback,
  skeletonTheme = 'dark',
  ring = false,
}: {
  uri?: string;
  size: number;
  /** Transparent by default; the avatar's colour behind a picture with transparency. */
  backdrop?: string;
  /** Corner radius; a circle by default. */
  radius?: number;
  fallback?: ReactNode;
  /** `light` on a light backdrop. */
  skeletonTheme?: 'dark' | 'light';
  /** Figma `Friend/Card`'s 2 dp white ring around the picture, which makes it 4 dp wider. */
  ring?: boolean;
}) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [uri]);
  const picture = !!uri && !failed;
  const pending = picture && !loaded;
  const corner = radius ?? size / 2;
  const circle = (
    <View
      style={[
        styles.box,
        { width: u(size), height: u(size), borderRadius: u(corner) },
        !pending && !!backdrop && { backgroundColor: backdrop },
      ]}
    >
      {picture ? (
        <Image
          source={{ uri }}
          style={[StyleSheet.absoluteFill, pending && styles.hidden]}
          resizeMode="cover"
          resizeMethod="resize"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      ) : (
        fallback
      )}
      {pending && (
        <Skeleton
          width="100%"
          height={size}
          radius={corner}
          theme={skeletonTheme}
          style={StyleSheet.absoluteFill}
        />
      )}
    </View>
  );
  return ring ? (
    <View
      style={[
        styles.ring,
        {
          width: u(size + 4),
          height: u(size + 4),
          borderRadius: u(corner + 2),
        },
      ]}
    >
      {circle}
    </View>
  ) : (
    circle
  );
}

// The View clips the picture (`overflow: hidden`); the Image just fills it.
const styles = StyleSheet.create({
  box: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  hidden: { opacity: 0 },
  ring: {
    borderWidth: u(2),
    borderColor: colors.white,
    overflow: 'hidden',
  },
});
