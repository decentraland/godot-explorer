import { ReactNode, useEffect, useRef } from 'react';
import { ScrollView, StyleProp, StyleSheet, ViewStyle } from 'react-native';
import { layout, ScrollFade, space, u } from '@dcl/ui-native';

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

/** Room left of the first item for its selected ring, drawn outside the card. */
const RING = space['2xs'];

/** Figma `ScrollFade` is as wide as the card column: a scrolled row is cut at the cards' left
 * edge (save its ring) and fades out at their right edge. */
const styles = StyleSheet.create({
  row: { flexGrow: 0 },
  fade: { marginLeft: layout.gutter - RING, marginRight: layout.gutter },
  /** The fade's width, so the last item scrolls clear of it. */
  fadeContent: { paddingLeft: RING, paddingRight: u(40) },
});
