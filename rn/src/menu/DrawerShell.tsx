import { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  BottomNav,
  colors,
  LinearFill,
  radius,
  RailKey,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import type { MenuSection } from './drawerState';

export const RAIL_W = u(50);
export const PANEL_W = u(312);
export const DRAWER_H = u(320);
export const DRAWER_LEFT = u(54);
export const DRAWER_TOP = u(16);

/** The rail's entries as the design system's `NavBar` names them; Exit is last and not a section. */
const RAIL: { key: MenuSection | 'exit'; rail: RailKey; label: string }[] = [
  { key: 'discover', rail: 'explore', label: 'MENU_DISCOVER' },
  { key: 'social', rail: 'social', label: 'MENU_SOCIAL' },
  { key: 'notifications', rail: 'alerts', label: 'MENU_NOTIFICATIONS' },
  { key: 'backpack', rail: 'backpack', label: 'MENU_BACKPACK' },
  { key: 'settings', rail: 'settings', label: 'MENU_SETTINGS' },
  { key: 'exit', rail: 'exit', label: 'MENU_EXIT' },
];

const RAIL_PAD = u(20);
const ITEM_H = u(32);

/** The rail, and one of its entries, on screen: entries are spread evenly with Exit last. */
export function railRect(section?: MenuSection) {
  const rail = {
    left: DRAWER_LEFT,
    top: DRAWER_TOP,
    width: RAIL_W,
    height: DRAWER_H,
  };
  if (!section) {
    return rail;
  }
  const count = RAIL.length;
  const gap = (DRAWER_H - 2 * RAIL_PAD - count * ITEM_H) / (count - 1);
  const found = RAIL.findIndex(item => item.key === section);
  const index = found < 0 ? RAIL.length - 1 : found;
  return {
    ...rail,
    top: DRAWER_TOP + RAIL_PAD + index * (ITEM_H + gap),
    height: ITEM_H,
  };
}

/** The design system's landscape `NavBar` plus the gradient panel; `children` is the active
 * section's content. */
export function DrawerShell({
  active,
  unreadNotifications,
  onSelect,
  onExit,
  children,
}: {
  active: MenuSection;
  unreadNotifications: boolean;
  onSelect: (section: MenuSection) => void;
  onExit: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.root}>
      <BottomNav<RailKey>
        landscape
        active={RAIL.find(item => item.key === active)?.rail ?? 'explore'}
        items={RAIL.map(item => item.rail)}
        badges={{ alerts: unreadNotifications }}
        labels={Object.fromEntries(
          RAIL.map(item => [item.rail, t(item.label as 'MENU_DISCOVER')]),
        )}
        onChange={key => {
          const found = RAIL.find(item => item.rail === key)?.key ?? 'discover';
          if (found === 'exit') {
            onExit();
          } else {
            onSelect(found);
          }
        }}
        style={styles.rail}
      />
      <View style={styles.panel}>
        <LinearFill
          stops={[
            { offset: 0, color: colors.purple450 },
            { offset: 1, color: colors.purple500 },
          ]}
        />
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    left: DRAWER_LEFT,
    top: DRAWER_TOP,
    height: DRAWER_H,
    flexDirection: 'row',
  },
  rail: {
    height: DRAWER_H,
    gap: 0,
    paddingVertical: RAIL_PAD,
    borderTopLeftRadius: radius.sm,
    borderBottomLeftRadius: radius.sm,
  },
  panel: {
    width: PANEL_W,
    borderTopRightRadius: radius.sm,
    borderBottomRightRadius: radius.sm,
    overflow: 'hidden',
  },
});
