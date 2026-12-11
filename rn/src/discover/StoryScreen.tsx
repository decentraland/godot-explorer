import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppText, colors, LinearFill, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { Place } from './api';
import { DiscoverHeader } from './DiscoverHeader';
import { getFlag } from './flags';
import { JumpButton } from './SheetParts';
import { Thumb } from './Thumb';

/**
 * Story viewer stub: a full-bleed place image with back and JUMP IN. Dark behind the `storyViewer`
 * flag until the story media source, entry point and paging exist.
 */
export function StoryScreen({
  place,
  onBack,
  onJump,
  enabled,
}: {
  place: Place;
  onBack: () => void;
  onJump: (place: Place) => void;
  enabled?: boolean;
}) {
  const insets = useSafeAreaInsets();
  if (!(enabled ?? getFlag('storyViewer'))) {
    return null;
  }
  return (
    <View style={styles.root}>
      <Thumb uri={place.image} width="100%" height="100%" radius={0} />
      <View style={styles.scrim} pointerEvents="none">
        <LinearFill
          stops={[
            { offset: 0, color: colors.black, opacity: 0 },
            { offset: 1, color: colors.black, opacity: 0.8 },
          ]}
        />
      </View>
      <View style={styles.header}>
        <DiscoverHeader title="" onBack={onBack} />
      </View>
      {/* The nav (77 dp over the inset) and the frame's 12 dp above it. */}
      <View style={[styles.info, { paddingBottom: insets.bottom + u(89) }]}>
        <AppText variant="Header/Title Landscape" numberOfLines={2}>
          {place.title}
        </AppText>
        <AppText variant="Body/Large" style={styles.by}>
          {t('COMMON_BY')}{' '}
          <AppText variant="Badge/Title">{place.creator}</AppText>
        </AppText>
        <View style={styles.jump}>
          <JumpButton glyph={false} onPress={() => onJump(place)} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, backgroundColor: colors.shadow },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '45%' },
  header: { position: 'absolute', left: 0, right: 0, top: 0 },
  info: { position: 'absolute', left: u(24), right: u(24), bottom: 0 },
  by: { marginTop: u(6), color: colors.lavenderLight },
  jump: { flexDirection: 'row', marginTop: u(17.5) },
});
