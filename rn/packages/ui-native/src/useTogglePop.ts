import { useEffect, useRef } from 'react';
import { Animated, Easing } from 'react-native';

/** Scale pop of a toggle that a tap turns on: 0.5 → 1.12 at 100 ms → 1 at 300 ms. Call `arm` in
 * the press handler; turning on any other way (mount, server state) and turning off stay still. */
export function useTogglePop(on: boolean) {
  const scale = useRef(new Animated.Value(1)).current;
  const armed = useRef(false);
  useEffect(() => {
    if (on && armed.current) {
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
    armed.current = false;
  }, [on, scale]);
  return {
    style: { transform: [{ scale }] },
    arm: () => {
      armed.current = !on;
    },
  };
}
