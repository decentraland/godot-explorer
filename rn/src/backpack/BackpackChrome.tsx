import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { BackpackHeader } from './BackpackHeader';
import { FilterMenu } from './FilterMenu';
import type { EmptyCopy } from './platformPolicy';
import { BackpackController } from './useBackpack';

export type SubRow = 'tiles' | 'pills';

export type LayoutProps = {
  subRow?: SubRow;
  controller: BackpackController;
  copy: EmptyCopy;
  /** Credits balance to show over the avatar, or null for none. */
  credits?: number | null;
  /** Portrait only: the app's bottom navigation, or the entry flow's Continue button. */
  footer?: ReactNode;
  onBack?: () => void;
  /** The Wearables / Emotes switch and the filter; off while the entry flow edits a look. */
  tools?: boolean;
};

export function BackButton({
  onPress,
  style,
  size = 22,
}: {
  onPress: () => void;
  style: object;
  /** The arrow's size in dp, centred in the 32 dp box. */
  size?: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('BACKPACK_BACK')}
      onPress={onPress}
      hitSlop={12}
      style={[styles.back, style]}
    >
      <Icon name="back" size={size} />
    </Pressable>
  );
}

export function HeaderRow({
  controller,
  filterGap,
  pillGap,
  filterFirst,
  credits,
}: {
  controller: BackpackController;
  filterGap?: number;
  pillGap?: number;
  filterFirst?: boolean;
  credits?: number | null;
}) {
  const { state, dispatch } = controller;
  return (
    <BackpackHeader
      mode={state.mode}
      menuOpen={state.filterMenuOpen}
      filtered={state.filter !== 'all'}
      filterGap={filterGap}
      pillGap={pillGap}
      filterFirst={filterFirst}
      credits={credits}
      onMode={mode => dispatch({ type: 'mode', mode })}
      onFilter={() => dispatch({ type: 'toggleFilterMenu' })}
    />
  );
}

/** Dropdown under the filter button plus a backdrop that closes it on any outside tap. */
export function FilterOverlay({
  controller,
  position,
}: {
  controller: BackpackController;
  position: { top: number; left?: number; right?: number };
}) {
  const { state, dispatch } = controller;
  if (!state.filterMenuOpen) {
    return null;
  }
  return (
    <>
      <Pressable
        accessibilityLabel={t('BACKPACK_FILTER')}
        style={styles.backdrop}
        onPress={() => dispatch({ type: 'closeFilterMenu' })}
      />
      <View style={[styles.menu, position]}>
        <FilterMenu
          value={state.filter}
          onChange={filter => dispatch({ type: 'filter', filter })}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  back: {
    position: 'absolute',
    width: u(32),
    height: u(32),
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    zIndex: 4,
    backgroundColor: 'transparent',
  },
  menu: { position: 'absolute', zIndex: 5 },
});
