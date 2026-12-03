import { useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import {
  AppText,
  colors,
  Feature,
  FEATURE,
  PageDots,
  Skeleton,
  SnapCarousel,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { mockArt } from './Thumb';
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
        image={banner.image}
        art={mockArt(banner.image)}
        state={active ? 'Selected' : 'Default'}
        progress={position.interpolate({
          inputRange: [-1, 0, 1],
          outputRange: [0, 1, 0],
        })}
        onPress={onOpen}
        jumpLabel={t('COMMON_JUMP_IN')}
        action={
          banner.cta === 'button' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('COMMON_JUMP_IN')}
              onPress={onJump}
              style={styles.jump}
            >
              <AppText variant="button" style={styles.jumpText}>
                {t('COMMON_JUMP_IN')}
              </AppText>
            </Pressable>
          ) : undefined
        }
      />
    </Animated.View>
  );
}

/** Snap carousel of featured places with a dot indicator; the skeleton is one banner-sized block. */
export function FeatureBanners({
  banners,
  loading,
  onOpen,
  onJump,
  initialIndex = 0,
}: {
  banners: Banner[] | null;
  loading: boolean;
  onOpen: (banner: Banner) => void;
  onJump: (banner: Banner) => void;
  initialIndex?: number;
}) {
  const [index, setIndex] = useState(initialIndex);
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
        gap={8}
        inset={24}
        keyOf={b => b.id}
        onIndexChange={setIndex}
        renderItem={(banner, i, position) => (
          <BannerCard
            banner={banner}
            position={position}
            active={i === index}
            onOpen={() => onOpen(banner)}
            onJump={() => onJump(banner)}
          />
        )}
      />
      <View style={styles.dots}>
        <PageDots round dark count={banners.length} index={index} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: u(16.5) },
  wrapLoading: { marginTop: u(9.5) },
  skeleton: { marginLeft: u(24) },
  jump: {
    position: 'absolute',
    right: u(16),
    bottom: u(16),
    width: u(107),
    height: u(24),
    borderRadius: u(4),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ruby,
  },
  jumpText: { fontFamily: 'Inter-Bold', fontSize: u(10) },
  dots: { marginTop: u(8) },
});
