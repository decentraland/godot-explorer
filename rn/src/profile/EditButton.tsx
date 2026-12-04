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

const COMPACT_HEIGHT = u(30);

/** EDIT PROFILE: outlined, dark fill; `compact` is the landscape size. */
export function EditButton({
  onPress,
  compact = false,
}: {
  onPress: () => void;
  compact?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('PROFILE_EDIT_PROFILE_CAPS')}
      onPress={onPress}
      hitSlop={{
        top: Math.max(0, (minTouchTarget - COMPACT_HEIGHT) / 2),
        bottom: Math.max(0, (minTouchTarget - COMPACT_HEIGHT) / 2),
      }}
      style={({ pressed }) => [
        styles.button,
        compact ? styles.compact : styles.large,
        pressed && styles.pressed,
      ]}
    >
      <Icon name="editPen" size={compact ? 12 : 16} strokeWidth={1.4} />
      <AppText
        variant="button"
        style={[styles.label, { fontSize: u(compact ? 11 : 16) }]}
      >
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
    borderRadius: u(8),
    borderWidth: 1,
    borderColor: colors.white30,
    backgroundColor: colors.black40,
    gap: u(8),
  },
  large: { height: u(48), alignSelf: 'stretch' },
  compact: { height: COMPACT_HEIGHT, paddingHorizontal: u(12) },
  label: { fontFamily: fonts.bold, textTransform: 'uppercase' },
  pressed: { opacity: 0.8 },
});
