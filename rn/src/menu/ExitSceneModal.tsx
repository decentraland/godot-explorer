import { useEffect } from 'react';
import { Dialog } from '@dcl/ui-native';
import { trackClick, trackScreen } from '../analytics';
import { t } from '../i18n';

/** "Leave {scene}?" over the menu; STAY, a tap outside and Android back all keep the player in. */
export function ExitSceneModal({
  sceneName,
  openedFrom,
  onStay,
  onLeave,
}: {
  sceneName: string;
  openedFrom: 'navbar' | 'explore_more';
  onStay: () => void;
  onLeave: () => void;
}) {
  useEffect(() => {
    trackScreen('EXIT_MODAL', { opened_from: openedFrom });
  }, [openedFrom]);
  return (
    <Dialog
      visible
      title={t('MENU_EXIT_TITLE', { scene: sceneName })}
      body={t('MENU_EXIT_BODY')}
      onRequestClose={onStay}
      buttons={[
        {
          label: t('MENU_EXIT_STAY'),
          tone: 'secondary',
          onPress: () => {
            trackClick('stay', 'EXIT_MODAL');
            onStay();
          },
        },
        {
          label: t('MENU_EXIT_LEAVE'),
          onPress: () => {
            trackClick('leave', 'EXIT_MODAL');
            onLeave();
          },
        },
      ]}
    />
  );
}
