import { useState } from 'react';
import { useFacePicture } from '../profile/facePicture';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { alpha, colors, Icon, LinearFill, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { HUD_SIZES } from './layout';

const BACK = [
  { offset: 0, color: colors.white },
  { offset: 1, color: colors.lavenderLight },
];

/** Avatar face in a snow ring; opens the menu.
 * Figma Button/HUDProfile (HUD-Revamp 1655:30713). */
export function MenuButton({
  face,
  onPress,
}: {
  face?: string;
  onPress: () => void;
}) {
  const uri = useFacePicture() ?? face;
  const [failed, setFailed] = useState<string>();
  const size = u(HUD_SIZES.menu / 2);
  const round = { width: size, height: size, borderRadius: size / 2 };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('HUD_MENU')}
      onPress={onPress}
      style={round}
    >
      {({ pressed }) => (
        <>
          <View style={[styles.clip, round]}>
            <LinearFill
              stops={BACK}
              start={{ x: 0.09, y: 0.23 }}
              end={{ x: 0.79, y: 0.92 }}
            />
            {uri && uri !== failed ? (
              <Image
                source={{ uri }}
                style={styles.face}
                onError={() => setFailed(uri)}
              />
            ) : (
              <Icon name="user" size={22} color={colors.silver} />
            )}
          </View>
          <View style={[styles.ring, round]} pointerEvents="none" />
          {pressed && (
            <View style={[styles.outline, round]} pointerEvents="none" />
          )}
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  clip: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  face: { ...StyleSheet.absoluteFill },
  ring: {
    ...StyleSheet.absoluteFill,
    borderWidth: u(0.57),
    borderColor: colors.snow,
  },
  // Figma: an 8 px lavender-light stroke at 70% under a 4 px layer blur, centred on the edge.
  outline: {
    ...StyleSheet.absoluteFill,
    boxShadow: [
      {
        offsetX: 0,
        offsetY: 0,
        blurRadius: u(2),
        spreadDistance: u(1),
        color: alpha['lavender-70'],
      },
      {
        inset: true,
        offsetX: 0,
        offsetY: 0,
        blurRadius: u(2),
        spreadDistance: u(1),
        color: alpha['lavender-70'],
      },
    ],
  },
});
