import { Pressable, StyleSheet, View } from 'react-native';
import {
  AppText,
  colors,
  Icon,
  MenuNavItem,
  minTouchTarget,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { sectionsFor, SectionKey } from './sections';

/** The section rows (`Menu/NavItem`): Large in the portrait list, Small in the landscape column,
 * where `selected` marks the open one. */
export function SectionRows({
  devTools,
  portrait = false,
  selected,
  guest = false,
  size,
  onSelect,
}: {
  devTools: boolean;
  portrait?: boolean;
  selected?: SectionKey | null;
  guest?: boolean;
  size: 'Large' | 'Small';
  onSelect: (key: SectionKey) => void;
}) {
  return (
    <View style={size === 'Large' ? styles.listRows : styles.tightRows}>
      {sectionsFor(devTools, portrait).map(s => (
        <MenuNavItem
          key={s.key}
          label={t(s.label)}
          size={size}
          selected={selected === s.key}
          badge={guest && s.key === 'account'}
          onPress={() => onSelect(s.key)}
        />
      ))}
    </View>
  );
}

/** "Version 1.14.0" with a copy icon. */
export function VersionRow({
  version,
  onCopy,
}: {
  version: string;
  onCopy: () => void;
}) {
  return (
    <View style={styles.version}>
      <AppText variant="caption" style={styles.versionText}>
        {t('SETTINGS_VERSION', { version })}
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('SETTINGS_COPY_VERSION')}
        disabled={!version}
        style={styles.copy}
        onPress={onCopy}
      >
        <Icon name="copy" size={18} color={colors.lavenderLight} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // Figma: 30px between rows and 80px from the title to the first row's text.
  listRows: { gap: u(15), paddingTop: u(6.5) },
  tightRows: { gap: u(4) },
  version: { flexDirection: 'row', alignItems: 'center', gap: u(8) },
  copy: {
    minHeight: minTouchTarget,
    minWidth: minTouchTarget,
    justifyContent: 'center',
  },
  versionText: { color: colors.lavenderLight, flexShrink: 1 },
});
