import { useEffect, useRef } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleProp,
  StyleSheet,
  TextStyle,
  View,
} from 'react-native';
import { AppText } from '../AppText';

const DOTS = [1, 2, 3];
const STEP_MS = 300;
const LOOP_MS = STEP_MS * (DOTS.length + 1);

/** One more dot every 300 ms, looping; all three, still, with Reduce Motion. Hidden dots keep their
 * space, so the button never moves.
 * Figma Motion/Loading dots: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1616-409
 */
function LoadingDots({ style }: { style: StyleProp<TextStyle> }) {
  const elapsed = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let loop: Animated.CompositeAnimation | undefined;
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then(reduced => {
      if (cancelled) {
        return;
      }
      if (reduced) {
        elapsed.setValue(LOOP_MS);
        return;
      }
      loop = Animated.loop(
        Animated.timing(elapsed, {
          toValue: LOOP_MS,
          duration: LOOP_MS,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      );
      loop.start();
    });
    return () => {
      cancelled = true;
      loop?.stop();
    };
  }, [elapsed]);
  return DOTS.map(dot => (
    <Animated.View
      key={dot}
      style={{
        opacity: elapsed.interpolate({
          inputRange: [0, dot * STEP_MS - 1, dot * STEP_MS, LOOP_MS],
          outputRange: [0, 0, 1, 1],
        }),
      }}
    >
      <AppText variant="button" style={style}>
        .
      </AppText>
    </Animated.View>
  ));
}

/** The label of `Button` and `LoginButton`, followed by the animated dots while `loading`. */
export function ButtonLabel({
  label,
  loading,
  style,
}: {
  label: string;
  loading: boolean;
  style: StyleProp<TextStyle>;
}) {
  if (!loading) {
    return (
      <AppText variant="button" style={style}>
        {label}
      </AppText>
    );
  }
  return (
    <View style={styles.row}>
      <AppText variant="button" style={[style, styles.shrink]}>
        {label}
      </AppText>
      <LoadingDots style={style} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', flexShrink: 1 },
  shrink: { flexShrink: 1 },
});
