import { useEffect, useMemo, useRef } from 'react';
import { Animated, Dimensions, PanResponder, StyleSheet, View } from 'react-native';
import { u } from '@dcl/ui-native';
import { NotificationCard } from '../menu/NotificationCard';
import type { MenuNotification } from '../menu/types';
import { TOAST_SHOW_MS } from './notificationToasts';

/** 1.x's toast motion: down in 300 ms, up in 200 ms, a fling away in 400 ms. */
const SLIDE_IN_MS = 300;
const SLIDE_OUT_MS = 200;
const FLING_MS = 400;
/** 1.x's 800 px/s on a 720 px high viewport. */
const FLING_SPEED = 0.4;
/** 1.x's 15 px between a tap and a drag. */
const DRAG_SLOP = 7.5;
/** Above the screen: the card (133 px) and its top margin. */
const HIDDEN = 70;

/**
 * Figma `Notifications-InGame`: the newest notification at the top centre of the world, on the HUD's
 * top line. A tap opens it; a fling up or to a side dismisses it as read; a slow drag springs back.
 */
export function NotificationToast({
  item,
  top,
  now,
  onOpen,
  onDismiss,
  onDone,
  showMs = TOAST_SHOW_MS,
  animate = true,
}: {
  item: MenuNotification;
  top: number;
  now: number;
  onOpen: (item: MenuNotification) => void;
  onDismiss: (item: MenuNotification) => void;
  /** It left the screen, whichever way. */
  onDone: (id: string) => void;
  /** `Infinity` keeps it up (the gallery). */
  showMs?: number;
  animate?: boolean;
}) {
  const shown = useRef(new Animated.Value(animate ? 0 : 1)).current;
  const drag = useRef(new Animated.ValueXY()).current;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ item, onOpen, onDismiss, onDone, showMs, animate });
  latest.current = { item, onOpen, onDismiss, onDone, showMs, animate };

  const { leave, wait, pan } = useMemo(() => {
    const done = () => latest.current.onDone(latest.current.item.id);
    const hide = () => {
      clearTimeout(timer.current);
      Animated.timing(shown, {
        toValue: 0,
        duration: latest.current.animate ? SLIDE_OUT_MS : 0,
        useNativeDriver: true,
      }).start(done);
    };
    const schedule = () => {
      clearTimeout(timer.current);
      if (Number.isFinite(latest.current.showMs)) {
        timer.current = setTimeout(hide, latest.current.showMs);
      }
    };
    const back = () => {
      Animated.spring(drag, {
        toValue: { x: 0, y: 0 },
        useNativeDriver: true,
      }).start();
      schedule();
    };
    let sideways = false;
    const responder = PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => {
        const slop = u(DRAG_SLOP);
        if (Math.abs(g.dx) <= slop && g.dy >= -slop) {
          return false;
        }
        sideways = Math.abs(g.dx) > Math.abs(g.dy);
        return true;
      },
      onPanResponderGrant: () => clearTimeout(timer.current),
      onPanResponderMove: (_, g) =>
        drag.setValue(
          sideways ? { x: g.dx, y: 0 } : { x: 0, y: Math.min(0, g.dy) },
        ),
      onPanResponderRelease: (_, g) => {
        const speed = sideways ? Math.abs(g.vx) : -g.vy;
        if (speed < FLING_SPEED) {
          back();
          return;
        }
        const away = Dimensions.get('window').width;
        latest.current.onDismiss(latest.current.item);
        Animated.timing(drag, {
          toValue: sideways
            ? { x: Math.sign(g.dx) * away, y: 0 }
            : { x: 0, y: -away },
          duration: FLING_MS,
          useNativeDriver: true,
        }).start(done);
      },
      onPanResponderTerminate: back,
    });
    return { leave: hide, wait: schedule, pan: responder };
  }, [shown, drag]);

  useEffect(() => {
    Animated.timing(shown, {
      toValue: 1,
      duration: latest.current.animate ? SLIDE_IN_MS : 0,
      useNativeDriver: true,
    }).start(wait);
    return () => clearTimeout(timer.current);
  }, [shown, wait]);

  const slide = shown.interpolate({
    inputRange: [0, 1],
    outputRange: [-(top + u(HIDDEN)), 0],
  });
  return (
    <View
      style={[styles.lane, { top }]}
      pointerEvents="box-none"
      accessibilityLiveRegion="polite"
    >
      <Animated.View
        {...pan.panHandlers}
        style={{
          transform: [
            { translateY: Animated.add(slide, drag.y) },
            { translateX: drag.x },
          ],
        }}
      >
        <NotificationCard
          item={item}
          now={now}
          inGame
          onPress={() => {
            latest.current.onOpen(latest.current.item);
            leave();
          }}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  lane: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
});
