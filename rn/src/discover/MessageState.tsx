import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { EmptyState, u } from '@dcl/ui-native';

const ICONS = { search: 'search', offline: 'noConnection' } as const;

/** No results, search error and connection lost: the design system's empty state centred on the
 * screen at 70%. Tapping it retries, when there is something to retry. */
export function MessageState({
  glyph,
  title,
  body,
  onRetry,
}: {
  glyph: keyof typeof ICONS;
  title: string;
  body: string;
  onRetry?: () => void;
}) {
  return (
    <View
      pointerEvents="box-none"
      style={[styles.root, { height: useWindowDimensions().height }]}
    >
      <Pressable
        accessibilityRole={onRetry ? 'button' : undefined}
        accessibilityLabel={
          onRetry ? `${title}. ${body}`.replace(/\s+/g, ' ') : undefined
        }
        disabled={!onRetry}
        onPress={onRetry}
        style={styles.block}
      >
        <EmptyState icon={ICONS[glyph]} title={title} body={body} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: u(28),
    paddingHorizontal: u(24),
  },
  block: { alignSelf: 'stretch', opacity: 0.7 },
});
