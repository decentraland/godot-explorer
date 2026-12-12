import { IconName, Menu } from '@dcl/ui-native';
import { t } from '../i18n';

export type KebabAction = 'reload' | 'share' | 'reportContent' | 'reportBug';

const ITEMS: { action: KebabAction; icon: IconName; label: string }[] = [
  { action: 'reload', icon: 'menuReload', label: 'MENU_KEBAB_RELOAD' },
  { action: 'share', icon: 'menuShare', label: 'MENU_KEBAB_SHARE' },
  {
    action: 'reportContent',
    icon: 'menuReport',
    label: 'MENU_KEBAB_REPORT_CONTENT',
  },
  { action: 'reportBug', icon: 'menuBug', label: 'MENU_KEBAB_REPORT_BUG' },
];

/** The `Icon/Menu` glyphs are 32 px in the Figma menu. */
const ICON_SIZE = 16;

/** Popover under the header's three dots; the caller dismisses it on an outside tap. */
export function KebabMenu({
  onSelect,
}: {
  onSelect: (action: KebabAction) => void;
}) {
  return (
    <Menu
      items={ITEMS.map(item => ({
        key: item.action,
        icon: item.icon,
        iconSize: ICON_SIZE,
        label: t(item.label as 'MENU_KEBAB_SHARE'),
      }))}
      onSelect={onSelect}
    />
  );
}
