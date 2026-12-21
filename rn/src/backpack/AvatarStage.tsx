import {
  ComponentRef,
  ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  LayoutChangeEvent,
  PixelRatio,
  StyleSheet,
  View,
  ViewStyle,
  StyleProp,
} from 'react-native';
import { BrandBackground, colors, RadialFill, u } from '@dcl/ui-native';
import { core } from '../core';
import { CameraFocus, Control, CoreError } from '../core/native';
import { AvatarStill } from './AvatarStill';

const REPORT_INTERVAL_MS = 50;
/** Avatar windows on screen: a screen that replaces another one with its own window takes the
 * preview over instead of closing and reopening it (the engine takes ~0.5 s to show it again). */
let mountedHoles = 0;
// A replacement can unmount before its first measurement. It still owns the previous preview.
let previewOpen = false;
/** Figma `Background/Avatar` (1372 x 1475 px): noise, blend modes and blur that React Native cannot
 * render, exported whole as an image as its description asks. */
const spotlight = require('../assets/backpack-avatar-spotlight.webp');

const SPOTLIGHT = { width: u(686), height: u(737.5) };

/** The `Background` Glow (DS `BrandBackground`) over the whole screen and, over it, the avatar
 * spotlight: `center` across, its top edge at `top`, `scale` times its design size. */
export function BackpackStage({
  center,
  top,
  scale = 1,
}: {
  center: number;
  /** Plain numbers, or values that follow the sheet as it moves. */
  top: number | Animated.AnimatedInterpolation<number>;
  scale?: number | Animated.AnimatedInterpolation<number>;
}) {
  // Both sizes are set: an image with only a width keeps its file's height, and stretches.
  return (
    <View style={styles.stage} pointerEvents="none">
      <BrandBackground glow />
      <Animated.Image
        source={spotlight}
        style={[
          styles.spotlight,
          {
            left: Animated.subtract(
              center,
              Animated.multiply(scale, SPOTLIGHT.width / 2),
            ),
            top,
            width: Animated.multiply(scale, SPOTLIGHT.width),
            height: Animated.multiply(scale, SPOTLIGHT.height),
          },
        ]}
        resizeMode="stretch"
        fadeDuration={0}
      />
    </View>
  );
}

/** Purple stage: a glow centred on the avatar window (everything above `bottom`) and a floor halo at its feet. */
export function StageBackground({ bottom = 0 }: { bottom?: number }) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <View
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.purple500 }]}
      />
      <View style={[StyleSheet.absoluteFill, { bottom }]}>
        <RadialFill
          cx={0.5}
          cy={0.5}
          rx={0.7}
          ry={0.62}
          stops={[
            { offset: 0, color: '#C040F5' },
            { offset: 0.3, color: '#9430C3' },
            { offset: 0.65, color: '#5F1E83' },
            { offset: 1, color: '#3C1859' },
          ]}
        />
        <RadialFill
          cx={0.5}
          cy={0.94}
          rx={0.5}
          ry={0.08}
          stops={[
            { offset: 0, color: '#B659E8', opacity: 0.85 },
            { offset: 1, color: '#B659E8', opacity: 0 },
          ]}
        />
      </View>
    </View>
  );
}

/**
 * Transparent window the engine draws the 3D avatar into. The rectangle is reported to the core in device
 * pixels whenever it changes (sheet drag, rotation); closes the preview when it unmounts. With
 * `still`, the engine renders off-screen and the window shows the images it sends instead.
 */
export function AvatarHole({
  style,
  focus,
  ready = true,
  still = false,
  zoom = false,
  coverTop,
  children,
}: {
  style?: StyleProp<ViewStyle>;
  /** Shows images of the avatar (`AvatarStill`) instead of the engine's live view. */
  still?: boolean;
  /** Still: frames the head (FACE) instead of the whole body. */
  zoom?: boolean;
  /** Still: the top of whatever covers the window from below (the sheet), in the window's parent. */
  coverTop?: Animated.Value;
  /** False while the layout around the window is still settling: nothing is reported yet. */
  ready?: boolean;
  /** Camera framing applied once the preview exists. */
  focus?: CameraFocus;
  children?: ReactNode;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [top, setTop] = useState(0);
  const opened = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const report = useCallback(() => {
    if (!ready) {
      return;
    }
    ref.current?.measureInWindow((x, y, w, h) => {
      if (!alive.current || w <= 0 || h <= 0) {
        return;
      }
      const scale = PixelRatio.get();
      const first = !opened.current;
      opened.current = true;
      core().showAvatarPreview(
        {
          x: x * scale,
          y: y * scale,
          width: w * scale,
          height: h * scale,
        },
        still,
      );
      previewOpen = true;
      if (first && focus !== undefined) {
        core().control(new Control.FocusCamera({ focus }));
      }
    });
  }, [focus, ready, still]);

  const schedule = useCallback(() => {
    // The first rectangle goes out at once: the preview shows as soon as the window has a size.
    if (!opened.current) {
      report();
      return;
    }
    if (timer.current) {
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      report();
    }, REPORT_INTERVAL_MS);
  }, [report]);

  useEffect(() => {
    if (ready) {
      report();
    }
  }, [ready, report]);

  useEffect(() => {
    mountedHoles += 1;
    return () => {
      mountedHoles -= 1;
      alive.current = false;
      if (timer.current) {
        clearTimeout(timer.current);
      }
      // Decided after the commit, once a replacing screen has mounted its own window.
      requestAnimationFrame(() => {
        if (mountedHoles > 0 || !previewOpen) {
          return;
        }
        previewOpen = false;
        // An overlay can outlive InWorld during a scene load. Only the core knows if it's open.
        try {
          core().hideAvatarPreview();
        } catch (error) {
          // Entering or leaving a world may already have closed it.
          if (!(error instanceof CoreError.InvalidCall)) throw error;
        }
      });
    };
  }, []);

  return (
    // A still keeps touches in RN: under it is the world, not an avatar to drag.
    <View
      ref={ref}
      style={style}
      pointerEvents={still ? 'auto' : 'none'}
      onLayout={(event: LayoutChangeEvent) => {
        setTop(event.nativeEvent.layout.y);
        schedule();
      }}
    >
      {still ? <AvatarStill zoom={zoom} coverTop={coverTop} top={top} /> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  spotlight: { position: 'absolute' },
});
