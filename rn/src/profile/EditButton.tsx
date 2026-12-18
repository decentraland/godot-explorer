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
const PORTRAIT_HEIGHT = u(37);

/** EDIT PROFILE: outlined, dark fill; `compact` is the landscape size. */
export function EditButton({
  onPress,
  compact = false,
}: {
  onPress: () => void;
  compact?: boolean;
}) {
  const slop = Math.max(
    0,
    (minTouchTarget - (compact ? COMPACT_HEIGHT : PORTRAIT_HEIGHT)) / 2,
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('PROFILE_EDIT_PROFILE_CAPS')}
      onPress={onPress}
      hitSlop={{ top: slop, bottom: slop }}
      style={({ pressed }) => [
        styles.button,
        compact ? styles.compact : styles.large,
        pressed && styles.pressed,
      ]}
    >
      <Icon name="editPen" size={12} strokeWidth={1.4} />
      <AppText
        variant="button"
        style={[styles.label, { fontSize: u(compact ? 11 : 12) }]}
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
  large: {
    height: PORTRAIT_HEIGHT,
    alignSelf: 'stretch',
    borderColor: colors.snow,
    borderRadius: u(6),
    gap: u(5),
  },
  compact: { height: COMPACT_HEIGHT, paddingHorizontal: u(12) },
  label: { fontFamily: fonts.bold, textTransform: 'uppercase' },
  pressed: { opacity: 0.8 },
});
