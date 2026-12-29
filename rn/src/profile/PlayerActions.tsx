import { useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  AppText,
  Button,
  Dialog,
  Icon,
  IconButton,
  Menu,
  Spinner,
  colors,
  control,
  fonts,
  radius,
  space,
  u,
  type MenuItem,
} from '@dcl/ui-native';
import { t } from '../i18n';
import type { Relationship } from '../social/api';
import type { SocialSession } from '../social';

type Confirm = 'block' | 'unfriend' | 'report';
type Option = Confirm | 'retry' | 'mute' | 'unmute' | 'unblock' | 'cancel';
export type PlayerAction = Option | 'sendRequest' | 'accept';
export type PlayerState = {
  relationship: Relationship | 'loading' | 'error';
  muted?: boolean;
  muteFailed?: boolean;
  mutual?: Awaited<ReturnType<SocialSession['mutual']>>;
};
export type PlayerControls = PlayerState & {
  run: (action: PlayerAction) => void;
  busy?: boolean;
  initialOverlay?: 'menu' | Confirm;
};

const dialogs = {
  block: [
    'PROFILE_BLOCK_TITLE',
    'PROFILE_BLOCK_BODY',
    'PROFILE_BLOCK',
    'block',
  ],
  unfriend: [
    'PROFILE_UNFRIEND_TITLE',
    'PROFILE_UNFRIEND_BODY',
    'PROFILE_UNFRIEND',
    'alert',
  ],
  report: [
    'PROFILE_REPORT_TITLE',
    'PROFILE_REPORT_BODY',
    'PROFILE_REPORT',
    'report',
  ],
} as const;

export function PlayerActions({
  player,
  name,
}: {
  player: PlayerControls;
  name: string;
}) {
  const { relationship, muted, busy, run } = player;
  const [overlay, setOverlay] = useState(player.initialOverlay);
  const { width, height } = useWindowDimensions();
  const close = () => setOverlay(undefined);
  if (relationship === 'loading' || busy) return <Spinner />;
  if (relationship === 'error')
    return (
      <Button
        small
        label={t('COMMON_TRY_AGAIN')}
        onPress={() => run('retry')}
      />
    );
  const blocked = relationship === 'blocked';
  const friends = relationship === 'friends';
  const pending = relationship === 'sent';
  const items: MenuItem<Option>[] = [
    {
      key: player.muteFailed ? 'retry' : muted ? 'unmute' : 'mute',
      icon: 'menuMuteChat',
      label: t(
        player.muteFailed
          ? 'COMMON_TRY_AGAIN'
          : muted
          ? 'PROFILE_UNMUTE'
          : 'PROFILE_MUTE',
      ),
      tint: muted ? colors.ruby : undefined,
    },
  ];
  if (friends)
    items.push({
      key: 'unfriend',
      icon: 'menuUnfriend',
      label: t('PROFILE_UNFRIEND'),
    });
  if (pending)
    items.push({
      key: 'cancel',
      icon: 'menuPending',
      label: t('MENU_CANCEL_REQUEST'),
    });
  items.push(
    {
      key: blocked ? 'unblock' : 'block',
      icon: 'menuBlock',
      label: t(blocked ? 'PROFILE_UNBLOCK' : 'PROFILE_BLOCK'),
      tint: blocked ? colors.ruby : undefined,
    },
    { key: 'report', icon: 'menuReport', label: t('PROFILE_REPORT') },
  );
  const choose = (action: Option) => {
    if (action === 'block' || action === 'unfriend' || action === 'report')
      setOverlay(action);
    else {
      if (action !== 'mute' && action !== 'unmute') close();
      run(action);
    }
  };
  const confirm = overlay && overlay !== 'menu' ? overlay : undefined;
  const dialog =
    confirm && items.some(item => item.key === confirm) && dialogs[confirm];
  const accept = relationship === 'received';
  return (
    <>
      {relationship !== 'blockedBy' && (
        <View style={styles.primary}>
          {friends || pending ? (
            <Button
              small
              fullWidth
              tone="secondary"
              icon={pending ? 'menuPending' : 'menuFriends'}
              label={t(pending ? 'PROFILE_PENDING' : 'MENU_SOCIAL_TAB_FRIENDS')}
              onPress={() => setOverlay('menu')}
            />
          ) : blocked ? (
            <View style={[styles.status, styles.blocked]}>
              <Icon name="menuBlock" size={12} />
              <AppText variant="button" style={styles.label}>
                {t('PROFILE_BLOCKED')}
              </AppText>
            </View>
          ) : (
            <Button
              small
              fullWidth
              icon="menuAddFriend"
              label={t(accept ? 'MENU_ACCEPT' : 'MENU_SOCIAL_ADD_FRIEND')}
              onPress={() => run(accept ? 'accept' : 'sendRequest')}
            />
          )}
        </View>
      )}
      <IconButton
        accessibilityLabel={t('BADGES_ACTIONS')}
        icon="menuDot"
        onPress={() => setOverlay('menu')}
      />
      {overlay === 'menu' && (
        <Modal
          transparent
          statusBarTranslucent
          supportedOrientations={['portrait', 'landscape']}
          onRequestClose={close}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel={t('COMMON_CANCEL')}
            onPress={close}
          />
          <Menu
            items={items}
            onSelect={choose}
            style={width > height ? styles.menu : styles.tallMenu}
          />
        </Modal>
      )}
      {confirm && dialog && (
        <Dialog
          visible
          title={t(dialog[0], { name })}
          body={t(dialog[1])}
          icon={dialog[3]}
          onRequestClose={close}
          buttons={[
            { label: t('COMMON_CANCEL'), tone: 'secondary', onPress: close },
            {
              label: t(dialog[2]),
              onPress: () => {
                close();
                run(confirm);
              },
            },
          ]}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  primary: { width: u(115) },
  status: {
    minHeight: control.sm,
    backgroundColor: colors.black40,
    borderRadius: radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
  },
  blocked: { borderColor: colors.ruby, borderWidth: u(1) },
  label: {
    textTransform: 'uppercase',
    fontFamily: fonts.bold,
    fontSize: u(11),
  },
  menu: { position: 'absolute', top: u(60), right: u(53.5) },
  tallMenu: { position: 'absolute', top: u(100), right: space['2xl'] },
});
