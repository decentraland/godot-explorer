import { ComponentRef, ReactNode, useCallback, useEffect, useRef } from 'react';
import {
  PixelRatio,
  StyleSheet,
  View,
  ViewStyle,
  StyleProp,
} from 'react-native';
import { GodotSurface, hasGodotSurface } from 'dcl-godot-surface';
import { colors, RadialFill, Spinner } from '@dcl/ui-native';
import { core } from '../core';
import { CameraFocus, Control } from '../core/native';

const REPORT_INTERVAL_MS = 50;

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
  inset = 0,
  onSwipe,
  profile,
  loading = false,
  children,
}: {
  style?: StyleProp<ViewStyle>;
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
  children?: ReactNode;
}) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const opened = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const report = useCallback(() => {
    ref.current?.measureInWindow((x, y, w, h) => {
      if (!alive.current || w <= 0 || h <= 0) {
        return;
      }
      const scale = PixelRatio.get();
      const first = !opened.current;
      opened.current = true;
      const padX = w * inset;
      const padY = h * inset;
      core().showAvatarPreview({
        x: (x + padX) * scale,
        y: (y + padY) * scale,
        width: (w - padX * 2) * scale,
        height: (h - padY * 2) * scale,
      });
      if (first && focus !== undefined) {
        core().control(new Control.FocusCamera({ focus }));
      }
    });
  }, [focus, inset]);

  // Whose avatar to draw: sent whenever it changes, not only when the hole lays out (the profile
  // of another player arrives after the first layout).
  useEffect(() => {
    if (profile !== undefined) {
      core().control(new Control.PreviewProfile({ address: profile }));
    }
  }, [profile]);

  const schedule = useCallback(() => {
    if (timer.current) {
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      report();
    }, REPORT_INTERVAL_MS);
  }, [report]);

  useEffect(
    () => () => {
      alive.current = false;
      if (timer.current) {
        clearTimeout(timer.current);
      }
      // The core keeps `InWorld` while the preview is an overlay, so the state cannot decide whether
      // the preview is live: always release it, and drop the call when the core closed it already.
      if (opened.current) {
        try {
          core().hideAvatarPreview();
        } catch {
          // Entering a world closes the preview before this unmount runs.
        }
      }
    },
    [],
  );

  return (
    <View ref={ref} style={style} pointerEvents="box-none" onLayout={schedule}>
      <View
        testID="avatar-surface"
        pointerEvents={loading ? 'none' : 'auto'}
        style={[StyleSheet.absoluteFill, loading && styles.hidden]}
      >
        {hasGodotSurface() && (
          <GodotSurface
            style={StyleSheet.absoluteFill}
            onSwipe={event => onSwipe?.(event.nativeEvent.direction)}
          />
        )}
      </View>
      {loading && (
        <View style={styles.loading} pointerEvents="none">
          <Spinner />
        </View>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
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
