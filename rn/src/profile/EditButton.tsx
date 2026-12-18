import { Pressable, StyleSheet } from 'react-native';
import {
  AppText,
  colors,
  fonts,
  Icon,
  minTouchTarget,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';

const PORTRAIT_HEIGHT = u(37);

export function EditButton({ onPress }: { onPress: () => void }) {
  const slop = Math.max(0, (minTouchTarget - PORTRAIT_HEIGHT) / 2);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('PROFILE_EDIT_PROFILE_CAPS')}
      onPress={onPress}
      hitSlop={{ top: slop, bottom: slop }}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Icon name="editPen" size={12} strokeWidth={1.4} />
      <AppText variant="button" style={styles.label}>
        {t('PROFILE_EDIT_PROFILE_CAPS')}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    backgroundColor: colors.black40,
    height: PORTRAIT_HEIGHT,
    alignSelf: 'stretch',
    borderColor: colors.snow,
    borderRadius: u(6),
    gap: u(5),
  },
  label: {
    fontFamily: fonts.bold,
    fontSize: u(12),
    textTransform: 'uppercase',
  },
  pressed: { opacity: 0.8 },
});
