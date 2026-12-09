import { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText, DiscoverCardSkeleton, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { Place } from './api';
import { Thumb } from './Thumb';

export type SkeletonType = ComponentProps<typeof DiscoverCardSkeleton>['type'];

/** "Jump back in" compact row: square thumbnail and a two-line title. */
export function CompactRow({
  place,
  onPress,
}: {
  place: Place;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={place.title}
      onPress={onPress}
      style={({ pressed }) => [styles.compact, pressed && styles.pressed]}
    >
      <Thumb uri={place.image} width={u(60)} height={u(60)} radius={4} />
      <View style={styles.compactText}>
        <AppText variant="button" numberOfLines={2} style={styles.compactTitle}>
          {place.title}
        </AppText>
      </View>
    </Pressable>
  );
}

/** Trailing skeleton card shown at the end of a rail while the next page loads. */
export function LoadMoreCard({ type }: { type: SkeletonType }) {
  return (
    <View accessibilityLabel={t('DISCOVER_LOAD_MORE')}>
      <DiscoverCardSkeleton type={type} />
    </View>
  );
}

export function PlaceSkeleton({ wide = false }: { wide?: boolean }) {
  return <DiscoverCardSkeleton type={wide ? 'event' : 'place'} />;
}

const styles = StyleSheet.create({
  compact: {
    maxWidth: u(206),
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(10),
  },
  compactText: { flexShrink: 1 },
  compactTitle: { fontSize: u(12), lineHeight: u(16) },
  pressed: { opacity: 0.85 },
});
