import { SIDE } from './gutter';
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import {
  Button,
  Feature,
  FEATURE,
  PageDots,
  Skeleton,
  SnapCarousel,
  u,
  space,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { mockArt } from './Thumb';
import { thumbnail } from './thumbs';
import type { Banner } from './types';

const { width: WIDTH, height: HEIGHT } = FEATURE;
/** Pulls a side card in so its visible edge sits 8 dp from the settled one, as in Discover-FeatureBanners. */
const SIDE_SHIFT = (WIDTH * (1 - FEATURE.defaultScale)) / 2;

function BannerCard({
  banner,
  position,
  active,
  onOpen,
  onJump,
}: {
  banner: Banner;
  position: Animated.AnimatedInterpolation<number>;
  active: boolean;
  onOpen: () => void;
  onJump: () => void;
}) {
  return (
    <Animated.View
      style={{
        transform: [
          {
            translateX: position.interpolate({
              inputRange: [-1, 0, 1],
              outputRange: [u(SIDE_SHIFT), 0, -u(SIDE_SHIFT)],
            }),
          },
        ],
      }}
    >
      <Feature
        title={banner.title || banner.place.title}
        image={thumbnail(banner.image, WIDTH, HEIGHT)}
        fallbackImage={banner.image}
        art={mockArt(banner.image)}
        state={active ? 'Selected' : 'Default'}
        progress={position.interpolate({
          inputRange: [-1, 0, 1],
          outputRange: [0, 1, 0],
        })}
        onPress={onOpen}
        onJump={onJump}
        jumpLabel={t('COMMON_JUMP_IN')}
        action={
          banner.cta === 'button' ? (
            <View style={styles.jump}>
              <Button
                small
                label={t('COMMON_JUMP_IN')}
                trailingIcon="jumpIn"
                onPress={onJump}
              />
            </View>
          ) : undefined
        }
      />
    </Animated.View>
  );
}

/** The dots keep their own index, set from the scroll as it moves, so following a finger does not
 * render the cards. */
function BannerDots({
  count,
  initialIndex,
  follow,
}: {
  count: number;
  initialIndex: number;
  follow: { current: ((index: number) => void) | undefined };
}) {
  const [index, setIndex] = useState(initialIndex);
  useEffect(() => {
    follow.current = setIndex;
    return () => {
      follow.current = undefined;
    };
  }, [follow]);
  return <PageDots round dark count={count} index={index} />;
}

/** Snap carousel of featured places with a dot indicator; the skeleton is one banner-sized block. */
export function FeatureBanners({
  banners,
  loading,
  onOpen,
  onJump,
  initialIndex = 0,
  reset,
}: {
  banners: Banner[] | null;
  loading: boolean;
  onOpen: (banner: Banner, index: number) => void;
  onJump: (banner: Banner) => void;
  initialIndex?: number;
  /** When it changes the carousel goes back to its first banner. */
  reset?: number;
}) {
  const [index, setIndex] = useState(initialIndex);
  const followDots = useRef<((index: number) => void) | undefined>(undefined);
  if (loading) {
    return (
      <View style={[styles.wrap, styles.wrapLoading]}>
        <Skeleton
          width={u(WIDTH)}
          height={HEIGHT}
          radius={4}
          style={styles.skeleton}
        />
      </View>
    );
  }
  if (!banners || banners.length === 0) {
    return null;
  }
  return (
    <View style={styles.wrap}>
      <SnapCarousel
        data={banners}
        itemWidth={WIDTH}
        gap={space.md}
        inset={space['2xl'] + u(SIDE)}
        keyOf={b => b.id}
        onIndexChange={setIndex}
        onScrollIndex={i => followDots.current?.(i)}
        loop
        autoPlayMs={3000}
        resetKey={reset}
        renderItem={(banner, i, position) => (
          <BannerCard
            banner={banner}
            position={position}
            active={i === index}
            onOpen={() => onOpen(banner, i)}
            onJump={() => onJump(banner)}
          />
        )}
      />
      <View style={styles.dots}>
        <BannerDots
          count={banners.length}
          initialIndex={index}
          follow={followDots}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: u(18.5) },
  wrapLoading: { marginTop: u(13.5) },
  skeleton: { marginLeft: space['2xl'] + u(SIDE) },
  jump: { position: 'absolute', right: u(16), bottom: u(16) },
  dots: { marginTop: space.md },
});
