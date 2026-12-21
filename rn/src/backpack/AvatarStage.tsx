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
  Image,
  PixelRatio,
  StyleSheet,
  View,
  ViewStyle,
  StyleProp,
} from 'react-native';
import {
  engineWindowIsHole,
  GodotSurface,
  hasGodotSurface,
} from 'dcl-godot-surface';
import {
  BrandBackground,
  colors,
  RadialFill,
  Spinner,
  u,
} from '@dcl/ui-native';
import { core } from '../core';
import { onCoreEvents } from '../core/events';
import { CameraFocus, Control } from '../core/native';
import { AvatarStill } from './AvatarStill';

export const REPORT_INTERVAL_MS = 50;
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
 * spotlight: `center` across, its top edge at `top`, `scale` times its design size.
 *
 * With `peek` and `progress` the spotlight travels between its resting size and the collapsed one
 * as the drawer moves, instead of swapping between the two: the sheet already reports its position
 * on every frame, and a background that jumps reads as the layout breaking. */
export function BackpackStage({
  center,
  top,
  scale = 1,
  peek,
  progress,
}: {
  center: number;
  top: number;
  scale?: number;
  peek?: { top: number; scale: number };
  /** 0 at the resting size, 1 fully collapsed. */
  progress?: Animated.Value;
}) {
  // Both sizes are set: an image with only a width keeps its file's height, and stretches.
  if (!peek || !progress) {
    const width = SPOTLIGHT.width * scale;
    return (
      <View style={styles.stage} pointerEvents="none">
        <BrandBackground glow />
        <Image
          source={spotlight}
          style={[
            styles.spotlight,
            {
              left: center - width / 2,
              top,
              width,
              height: SPOTLIGHT.height * scale,
            },
          ]}
          resizeMode="stretch"
          fadeDuration={0}
        />
      </View>
    );
  }
  const range = { inputRange: [0, 1] };
  const top_ = progress.interpolate({ ...range, outputRange: [top, peek.top] });
  const scale_ = progress.interpolate({
    ...range,
    outputRange: [scale, peek.scale],
  });
  const width = Animated.multiply(scale_, SPOTLIGHT.width);
  return (
    <View style={styles.stage} pointerEvents="none">
      <BrandBackground glow />
      <Animated.Image
        source={spotlight}
        style={[
          styles.spotlight,
          {
            left: Animated.subtract(center, Animated.divide(width, 2)),
            top: top_,
            width,
            height: Animated.multiply(scale_, SPOTLIGHT.height),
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
 * pixels whenever it changes (sheet drag, rotation); closes the preview when it unmounts.
 */
export function AvatarHole({
  style,
  focus,
  ready = true,
  still = false,
  zoom = false,
  coverTop,
  inset = 0,
  onSwipe,
  profile,
  loading = false,
  clip,
  children,
}: {
  style?: StyleProp<ViewStyle>;
  still?: boolean;
  zoom?: boolean;
  coverTop?: Animated.Value;
  /** False while the layout around the window is still settling: nothing is reported yet. */
  ready?: boolean;
  /** Camera framing applied once the preview exists. */
  focus?: CameraFocus;
  /**
   * The look being dressed is not on screen yet: the hole shows the loading spinner instead of the
   * engine's frame. Nothing overlaps the two, so the order cannot depend on who draws first.
   */
  loading?: boolean;
  /** Fraction of the area kept empty on every side: the avatar always fills the frame it is given. */
  inset?: number;
  /** A vertical drag over the avatar: -1 down, 1 up. Dragging it stays with the engine. */
  onSwipe?: (direction: number) => void;
  /** Whose avatar to show; empty is the player's own. */
  profile?: string;
  /**
   * How much of the window a drawer over it leaves visible, in device pixels from its top edge:
   * a focused category is framed inside that strip, so the camera follows the drawer. Left out,
   * nothing occludes the window. -2 centers the scene's asymmetric top/bottom margins.
   */
  clip?: number;
  children?: ReactNode;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const [top, setTop] = useState(0);
  const [revealed, setRevealed] = useState(!profile);
  const opened = useRef(false);
  const requestedFocus = useRef(focus ?? CameraFocus.Overall);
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
      const padX = w * inset;
      const padY = h * inset;
      // Where the engine's window starts: on Android it is the borrowed surface, so a screen
      // coordinate would place the preview a second time below the hole's own top.
      const local = !still && engineWindowIsHole();
      const originX = local ? 0 : x;
      const originY = local ? 0 : y;
      // Whose look the window shows has to be known before it opens, or the engine starts its own
      // look for a frame and the card paints the previous profile until the address arrives.
      if (profile !== undefined) {
        core().control(new Control.PreviewProfile({ address: profile }));
      }
      core().showAvatarPreview(
        {
          x: (originX + padX) * scale,
          y: (originY + padY) * scale,
          width: (w - padX * 2) * scale,
          height: (h - padY * 2) * scale,
        },
        still,
      );
      // Reset inherited framing on open, but don't undo a user's zoom on each measurement.
      if (first && !still) {
        core().control(
          new Control.FocusCamera({ focus: requestedFocus.current }),
        );
      }
    });
  }, [inset, profile, ready, still]);

  useEffect(() => {
    if (!still) core().control(new Control.PreviewClip({ bottom: clip ?? -1 }));
  }, [clip, still]);

  useEffect(() => {
    const next = focus ?? CameraFocus.Overall;
    if (requestedFocus.current === next) return;
    requestedFocus.current = next;
    if (opened.current && !still) {
      core().control(new Control.FocusCamera({ focus: next }));
    }
  }, [focus, still]);

  // Whose avatar to draw: sent whenever it changes, not only when the hole lays out (the profile
  // of another player arrives after the first layout). The remote surface stays hidden until the
  // engine reports the new look is in place, so the previous card's avatar can never show.
  useEffect(() => {
    if (!profile) {
      setRevealed(true);
      return undefined;
    }
    setRevealed(false);
    const stop = onCoreEvents({ avatarChanged: () => setRevealed(true) });
    const fallback = setTimeout(() => setRevealed(true), 1200);
    return () => {
      stop();
      clearTimeout(fallback);
    };
  }, [profile]);

  useEffect(() => {
    if (profile !== undefined) {
      core().control(new Control.PreviewProfile({ address: profile }));
    }
  }, [profile]);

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
      const wasOpen = opened.current;
      // Decided after the commit, once a replacing screen has mounted its own window.
      requestAnimationFrame(() => {
        if (mountedHoles > 0) {
          return;
        }
        // In world the preview is an overlay the state does not show, so hide it there too.
        // Entering a world from the preview already closed it, and closing it again is an
        // invalid call.
        const tag = core().state().tag;
        if (tag === 'AvatarPreview' || (tag === 'InWorld' && wasOpen)) {
          try {
            core().hideAvatarPreview();
          } catch {
            // Already closed by entering the world.
          }
        }
      });
    };
  }, []);

  return (
    <View
      ref={ref}
      style={style}
      pointerEvents={still ? 'auto' : 'box-none'}
      onLayout={event => {
        if (still) setTop(event.nativeEvent.layout.y);
        schedule();
      }}
    >
      {still ? (
        <AvatarStill zoom={zoom} coverTop={coverTop} top={top} />
      ) : (
        hasGodotSurface() && (
          <View
            testID="avatar-surface"
            pointerEvents={loading || !revealed ? 'none' : 'auto'}
            style={[
              StyleSheet.absoluteFill,
              (loading || !revealed) && styles.hidden,
            ]}
          >
            <GodotSurface
              style={StyleSheet.absoluteFill}
              onSwipe={event => onSwipe?.(event.nativeEvent.direction)}
            />
          </View>
        )
      )}
      {!still && (loading || !revealed) && (
        <View style={styles.loading} pointerEvents="none">
          <Spinner />
        </View>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  spotlight: { position: 'absolute' },
  // The engine's view stays mounted underneath: detaching it would hand the window back to the
  // world view and flash the game behind the spinner.
  hidden: { opacity: 0 },
  loading: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
