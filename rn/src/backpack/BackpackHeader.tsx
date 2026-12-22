import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CreditsBadge, IconButton, PillButton, space, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { Mode } from './backpackState';

/** Figma `Category Tabs`: both pills are 153 px wide, whatever their label. */
export const PILL_WIDTH = u(76.5);

/** Wearables / Emotes switch, the filter button and the iOS credits balance; the filter menu is
 * rendered by the screen. The pills sit on the row's centre line; only a side wider than its half
 * of the leftover space (a long balance) pushes them over. */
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
  /** Figma portrait: the filter at the row's start; landscape puts it after the pills. */
  filterFirst?: boolean;
  /** Balance shown at the row's end, or null for none. */
  credits?: number | null;
  /** Space between the pills and the filter button when it follows them. */
  filterGap?: number;
  /** Space between the two pills. */
  pillGap?: number;
}) {
  const [rowWidth, setRowWidth] = useState(0);
  const [endWidth, setEndWidth] = useState(0);
  // Explicit widths, not `flex` + `minWidth`: Yoga reserves a side's minimum before sharing the
  // free space, which would push the pills off centre even when the side's content fits.
  const free = rowWidth - 2 * PILL_WIDTH - pillGap;
  const end = Math.max(free / 2, endWidth);
  const measured = rowWidth > 0;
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
    <View
      style={styles.row}
      onLayout={event => setRowWidth(event.nativeEvent.layout.width)}
    >
      <View
        style={[styles.side, measured ? { width: free - end } : styles.fill]}
      >
        {filterFirst && filter}
      </View>
      <View style={[styles.row, { gap: pillGap }]}>
        <PillButton
          big
          color="Ruby"
          width={PILL_WIDTH}
          label={t('BACKPACK_WEARABLES')}
          selected={mode === 'wearables'}
          onPress={() => onMode('wearables')}
        />
        <PillButton
          big
          color="Ruby"
          width={PILL_WIDTH}
          label={t('BACKPACK_EMOTES')}
          selected={mode === 'emotes'}
          onPress={() => onMode('emotes')}
        />
      </View>
      <View
        style={[
          styles.side,
          filterFirst && styles.end,
          measured ? { width: end } : styles.fill,
        ]}
      >
        <View
          style={styles.row}
          onLayout={event => setEndWidth(event.nativeEvent.layout.width)}
        >
          {!filterFirst && (
            <View style={{ marginLeft: filterGap }}>{filter}</View>
          )}
          {credits != null && <CreditsBadge amount={credits} />}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  side: { flexDirection: 'row', alignItems: 'center' },
  // Only before measurement: even flex: 0 overrides an explicit width on web.
  fill: { flex: 1 },
  end: { justifyContent: 'flex-end' },
});
