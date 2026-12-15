import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';

/** How long a press may take to turn the toggle on: a press that changes nothing (e.g. dropped
 * while data loads) must not pop a later turn-on that comes from data. */
const ARM_WINDOW_MS = 500;

/** Scale pop of a toggle that a tap turns on: 0.5 → 1.12 at 100 ms → 1 at 300 ms. Call `arm` in
 * the press handler; turning on any other way (mount, server state) and turning off stay still. */
export function useTogglePop(on: boolean) {
  const scale = useRef(new Animated.Value(1)).current;
  const armedAt = useRef(0);
  useEffect(() => {
    if (on && Date.now() - armedAt.current < ARM_WINDOW_MS) {
      scale.setValue(0.5);
      Animated.sequence([
        Animated.timing(scale, {
          toValue: 1.12,
          duration: 100,
          easing: Easing.bezier(0, 0, 0.58, 1),
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: 1,
          duration: 200,
          easing: Easing.bezier(0.42, 0, 0.58, 1),
          useNativeDriver: true,
        }),
      ]).start();
    }
    armedAt.current = 0;
  }, [on, scale]);
  return {
    style: { transform: [{ scale }] },
    arm: () => {
      armedAt.current = on ? 0 : Date.now();
    },
  };
}
