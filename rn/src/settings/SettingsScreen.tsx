import { useCallback, useEffect, useState } from 'react';
import {
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppText,
  BrandBackground,
  colors,
  Icon,
  space,
  u,
  useToast,
} from '@dcl/ui-native';
import { AvatarHole, BackpackStage } from '../backpack/AvatarStage';
import { useStillAvatarPreview } from '../backpack/stillPreview';
import { hasNativeCore } from '../core/hasNativeCore';
import { t } from '../i18n';
import { getSettingsApi, SettingsApi } from './api';
import { isSplitLayout } from './format';
import { SectionBody, PreviewState } from './SectionBody';
import { SectionRows, VersionRow } from './SectionList';
import { SectionKey, sectionLabel } from './sections';
import { useReportBug } from './useReportBug';
import { useSettings } from './useSettings';

function BackButton({ onPress, size }: { onPress: () => void; size: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('SETTINGS_BACK')}
      hitSlop={12}
      onPress={onPress}
    >
      <Icon name="back" size={size} />
    </Pressable>
  );
}

/**
 * Portrait: root list, tap a row for its detail. Landscape: permanent section column on the left,
 * the selected section scrolling on the right.
 */
export function SettingsScreen({
  api = getSettingsApi(),
  footer,
  initialSection = null,
  preview,
  onClose,
  onSignedOut,
}: {
  api?: SettingsApi;
  /** Bottom nav, portrait only. */
  footer?: ReactNode;
  initialSection?: SectionKey | null;
  preview?: PreviewState;
  onClose?: () => void;
  onSignedOut?: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const onSaveError = useCallback(
    () => toast(t('SETTINGS_SAVE_FAILED'), { icon: 'warning' }),
    [toast],
  );
  const m = useSettings(api, onSaveError);
  const report = useReportBug(m.api);
  const split = isSplitLayout(width, height);
  const still = useStillAvatarPreview();
  const [section, setSection] = useState<SectionKey | null>(initialSection);
  const current = split ? section ?? 'graphics' : section;

  useEffect(() => {
    if (split || section === null) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSection(null);
      return true;
    });
    return () => sub.remove();
  }, [split, section]);

  const copyVersion = async () => {
    await m.api.copyText(m.version.full);
    toast(t('TOAST_VERSION_COPIED'), { icon: 'check' });
  };
  const versionText = m.env.devBuild ? m.version.full : m.version.short;
  const body = current && (
    <SectionBody
      section={current}
      m={m}
      preview={preview}
      onSignedOut={onSignedOut}
      onReportBug={report.open}
    />
  );

  const avoidKeyboard = Platform.OS === 'android' && current === 'dev';

  let tree: ReactNode;
  if (split) {
    const account = current === 'account';
    const left = Math.max(insets.left, u(60));
    const right = Math.max(insets.right, u(account ? 51 : 54.5));
    const columnEnd = left + u(188);
    const avatarWidth = (width - columnEnd - right) / 2 - u(2);
    tree = (
      <KeyboardAvoidingView
        behavior="padding"
        enabled={avoidKeyboard}
        style={[styles.root, styles.row]}
      >
        {account ? (
          <BackpackStage
            center={columnEnd + avatarWidth / 2}
            top={height / 2 - u(359)}
          />
        ) : (
          <BrandBackground glow />
        )}
        <View
          style={[
            styles.column,
            { marginLeft: left, paddingTop: Math.max(insets.top, u(12)) },
          ]}
        >
          <View style={styles.backRow}>
            <BackButton size={25} onPress={() => onClose?.()} />
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.sectionMenu}
            showsVerticalScrollIndicator={false}
          >
            <SectionRows
              devTools={m.env.devTools}
              selected={current}
              guest={m.account.guest}
              size="Small"
              onSelect={setSection}
            />
            <VersionRow version={versionText} onCopy={copyVersion} />
          </ScrollView>
        </View>
        {account && (
          <AvatarHole
            ready={hasNativeCore()}
            still={still}
            style={{
              width: avatarWidth,
              marginTop: u(46),
              marginBottom: u(34),
            }}
          />
        )}
        <ScrollView
          key={current}
          style={[styles.flex, { marginRight: right }, !account && styles.pane]}
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.paneContent,
            account && styles.accountContent,
          ]}
        >
          {body}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  } else {
    const goBack = current ? () => setSection(null) : onClose;
    tree = (
      <KeyboardAvoidingView
        behavior="padding"
        enabled={avoidKeyboard}
        style={styles.root}
      >
        <BrandBackground glow />
        <View style={[styles.portrait, { paddingTop: insets.top + u(17) }]}>
          <View style={[styles.header, !current && styles.headerRoot]}>
            {goBack && <BackButton size={30} onPress={goBack} />}
            <AppText variant="heading" style={styles.title}>
              {t(current ? sectionLabel(current) : 'SETTINGS_SETTINGS')}
            </AppText>
          </View>
          {current ? (
            <ScrollView
              key={current}
              style={styles.flex}
              automaticallyAdjustKeyboardInsets
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.detailContent}
            >
              {body}
            </ScrollView>
          ) : (
            <ScrollView
              style={styles.flex}
              contentContainerStyle={styles.sectionMenu}
              showsVerticalScrollIndicator={false}
            >
              <SectionRows
                devTools={m.env.devTools}
                size="Large"
                onSelect={setSection}
              />
              <View style={styles.rootVersion}>
                <VersionRow version={versionText} onCopy={copyVersion} />
              </View>
            </ScrollView>
          )}
        </View>
        {footer}
      </KeyboardAvoidingView>
    );
  }

  // Outside both trees so the form keeps its identity when the window turns.
  return (
    <>
      {tree}
      {report.modal}
    </>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, backgroundColor: colors.purple450 },
  flex: { flex: 1 },
  portrait: { flex: 1, paddingHorizontal: space['2xl'] },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginBottom: space['56'],
    minHeight: u(34),
  },
  headerRoot: { marginBottom: space['14'] },
  title: { fontSize: u(24) },
  detailContent: { flexGrow: 1, paddingBottom: u(24) },
  rootVersion: { paddingBottom: u(12), paddingLeft: u(1) },
  sectionMenu: { flexGrow: 1, justifyContent: 'space-between' },
  row: { flexDirection: 'row' },
  column: {
    width: u(188),
    paddingBottom: u(13),
  },
  backRow: {
    height: u(33),
    justifyContent: 'center',
    alignSelf: 'flex-start',
    marginLeft: -space.sm,
    marginBottom: space['26'],
  },
  pane: { marginLeft: u(71.5) },
  paneContent: { flexGrow: 1, paddingTop: u(58), paddingBottom: u(24) },
  accountContent: { paddingBottom: space['20'] },
});
