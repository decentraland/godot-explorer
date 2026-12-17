import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  AppText,
  Button,
  colors,
  Dialog,
  Dropdown,
  fonts,
  minTouchTarget,
  Notification,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { shortenAddress } from './format';
import type { SettingsModel } from './useSettings';

type DialogKind =
  | 'signOut'
  | 'delete'
  | 'deleteFailed'
  | 'deleteRequested'
  | null;

/** Identity, guest upgrade or email, then sign out and delete pinned to the bottom of the pane. */
export function AccountSection({
  m,
  onSignedOut,
  initialDialog = null,
}: {
  m: SettingsModel;
  onSignedOut?: () => void;
  initialDialog?: DialogKind;
}) {
  const { account, api } = m;
  const [dialog, setDialog] = useState<DialogKind>(initialDialog);

  const signOut = async () => {
    setDialog(null);
    await api.signOut();
    onSignedOut?.();
  };
  const deleteAccount = async () => {
    setDialog(null);
    const result = await api.deleteAccount();
    if (result.ok && result.deleted) {
      onSignedOut?.();
    } else if (result.ok) {
      setDialog('deleteRequested');
    } else {
      setDialog('deleteFailed');
    }
  };
  const cancel = { label: t('SETTINGS_CANCEL'), tone: 'secondary' as const };

  return (
    <View style={styles.root}>
      <View style={styles.top}>
        <View style={styles.identity}>
          <AppText variant="Title/Screen" numberOfLines={1} style={styles.name}>
            {account.name}
          </AppText>
          {!!account.tag && (
            <AppText variant="Account/Suffix" style={styles.tag}>
              {account.tag}
            </AppText>
          )}
        </View>
        <AppText variant="caption" style={styles.address}>
          {shortenAddress(account.address)}
        </AppText>
        <View style={styles.gap}>
          {account.guest ? (
            <Notification
              title={t('SETTINGS_UNLOCK_TITLE')}
              body={t('SETTINGS_UNLOCK_BODY')}
              actionLabel={t('SETTINGS_ADD_EMAIL')}
              onAction={() => {
                api.startEmailUpgrade();
              }}
            />
          ) : (
            <Dropdown
              readOnly
              label={t('SETTINGS_EMAIL')}
              value={account.email ?? ''}
              options={[
                { value: account.email ?? '', label: account.email ?? '' },
              ]}
              onChange={() => {}}
            />
          )}
        </View>
      </View>
      <View style={styles.bottom}>
        <Button
          big
          tone="secondary"
          icon="logout"
          label={t('CUSTOM_BUTTON_SIGN_OUT')}
          onPress={() => setDialog('signOut')}
        />
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t('SETTINGS_DELETE_LINK')}
          style={styles.deleteTarget}
          onPress={() => setDialog('delete')}
        >
          <AppText variant="B1" style={styles.delete}>
            {t('SETTINGS_DELETE_PROMPT')}
            <Text style={styles.deleteLink}>{t('SETTINGS_DELETE_LINK')}</Text>
          </AppText>
        </Pressable>
      </View>
      <Dialog
        visible={dialog === 'signOut'}
        title={t('SETTINGS_SIGN_OUT_TITLE')}
        body={t('SETTINGS_SIGN_OUT_BODY')}
        onRequestClose={() => setDialog(null)}
        buttons={[
          { ...cancel, onPress: () => setDialog(null) },
          {
            label: t('CUSTOM_BUTTON_SIGN_OUT'),
            onPress: () => {
              signOut();
            },
          },
        ]}
      />
      <Dialog
        visible={dialog === 'delete'}
        icon="alert"
        title={t('SETTINGS_DELETE_TITLE')}
        body={t('SETTINGS_DELETE_BODY')}
        onRequestClose={() => setDialog(null)}
        buttons={[
          { ...cancel, onPress: () => setDialog(null) },
          {
            label: t('SETTINGS_DELETE_CONFIRM'),
            onPress: () => {
              deleteAccount();
            },
          },
        ]}
      />
      <Dialog
        visible={dialog === 'deleteRequested'}
        title={t('SETTINGS_DELETE_REQUESTED_TITLE')}
        body={t('SETTINGS_DELETE_REQUESTED_BODY')}
        onRequestClose={() => setDialog(null)}
        buttons={[{ label: t('SETTINGS_OK'), onPress: () => setDialog(null) }]}
      />
      <Dialog
        visible={dialog === 'deleteFailed'}
        title={t('SETTINGS_DELETE_FAILED_TITLE')}
        body={t('SETTINGS_DELETE_FAILED_BODY')}
        onRequestClose={() => setDialog(null)}
        buttons={[{ label: t('SETTINGS_OK'), onPress: () => setDialog(null) }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'space-between' },
  top: { marginTop: -u(4) },
  identity: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
  },
  name: { flex: 1 },
  tag: { color: colors.lavender70, marginLeft: u(8) },
  address: {
    fontFamily: fonts.bold,
    fontSize: u(12),
    color: colors.lavenderLight,
    marginTop: u(4),
  },
  gap: { marginTop: u(26) },
  bottom: { gap: u(18), paddingTop: u(32) },
  deleteTarget: { minHeight: minTouchTarget, justifyContent: 'center' },
  delete: { textAlign: 'center' },
  deleteLink: { color: colors.ruby200, textDecorationLine: 'underline' },
});
