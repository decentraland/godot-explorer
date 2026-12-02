import { StyleSheet, View } from 'react-native';
import {
  CreditsBadge,
  IconButton,
  PillButton,
  space,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { Mode } from './backpackState';

/** Wearables / Emotes switch, the filter button and the iOS credits balance; the filter menu is
 * rendered by the screen. */
export function BackpackHeader({
  mode,
  menuOpen,
  filtered = false,
  onMode,
  onFilter,
  filterFirst = false,
  credits = null,
  filterGap = u(22),
  pillGap = space.lg,
}: {
  mode: Mode;
  menuOpen: boolean;
  /** A filter other than All is applied: the DS filter button's badge dot. */
  filtered?: boolean;
  onMode: (mode: Mode) => void;
  onFilter: () => void;
  /** Figma portrait: the filter leads the row; landscape keeps it after the pills. */
  filterFirst?: boolean;
  /** Balance shown at the end of the row, or null for none. */
  credits?: number | null;
  /** Space between the pills and the filter button (and the credits badge). */
  filterGap?: number;
  /** Space between the two pills. */
  pillGap?: number;
}) {
  const filter = (
    <IconButton
      icon="filter"
      accessibilityLabel={t('BACKPACK_FILTER')}
      selected={menuOpen}
      badge={filtered}
      onPress={onFilter}
    />
  );
  return (
    <View style={[styles.row, { gap: filterGap }]}>
      {filterFirst && filter}
      <View style={[styles.row, { gap: pillGap }]}>
        <PillButton
          big
          color="Ruby"
          label={t('BACKPACK_WEARABLES')}
          selected={mode === 'wearables'}
          onPress={() => onMode('wearables')}
        />
        <PillButton
          big
          color="Ruby"
          label={t('BACKPACK_EMOTES')}
          selected={mode === 'emotes'}
          onPress={() => onMode('emotes')}
        />
      </View>
      {!filterFirst && filter}
      {credits != null && <CreditsBadge amount={credits} />}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
