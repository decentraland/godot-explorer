import { useNav } from '../app/NavProvider';
import type { ScreenProps } from '../app/registry';
import { SettingsScreen } from './SettingsScreen';

/** The registered 'settings' screen: a tab at home, a pushed route from the world's menu. */
export function SettingsTab({ footer }: ScreenProps<'settings'>) {
  const { back } = useNav();
  return <SettingsScreen footer={footer} onClose={back} />;
}
