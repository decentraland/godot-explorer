import { ReactNode, useEffect, useRef } from 'react';
import { ScrollView, StyleProp, StyleSheet, ViewStyle } from 'react-native';
import { layout, ScrollFade, u } from '@dcl/ui-native';

/** A horizontally scrolling row of slots or swatches; `fade` ends it with the landscape `ScrollFade`. */
export function ScrollRow({
  fade = false,
  rewind = false,
  contentStyle,
  children,
}: {
  fade?: boolean;
  /** Turning true scrolls back to the start: a hidden section opens again at its start (as in 1.x). */
  rewind?: boolean;
  contentStyle: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const ref = useRef<ScrollView>(null);
  useEffect(() => {
    if (rewind) {
      ref.current?.scrollTo({ x: 0, animated: false });
    }
  }, [rewind]);
  const row = (
    <ScrollView
      ref={ref}
      removeClippedSubviews={false}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.row}
      contentContainerStyle={[contentStyle, fade && styles.fadeContent]}
    >
      {children}
    </ScrollView>
  );
  return fade ? <ScrollFade style={styles.fade}>{row}</ScrollFade> : row;
}

const styles = StyleSheet.create({
  row: { flexGrow: 0 },
  fade: { marginRight: layout.gutter },
  /** The fade's width, so the last item scrolls clear of it. */
  fadeContent: { paddingRight: u(40) },
});
