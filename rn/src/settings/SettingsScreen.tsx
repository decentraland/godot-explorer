import { useCallback, useEffect, useState } from 'react';
import {
  BackHandler,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { ReactNode } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandBackground, Header, space, u, useToast } from '@dcl/ui-native';
import { t } from '../i18n';
import { getSettingsApi, SettingsApi } from './api';
import { isSplitLayout } from './format';
import { SectionBody, PreviewState } from './SectionBody';
import { SectionRows, VersionRow } from './SectionList';
import { SectionKey, sectionLabel } from './sections';
import { useReportBug } from './useReportBug';
import { useSettings } from './useSettings';

/** Figma `Header` is 176 px tall with the status bar inside it. */
const HEADER_HEIGHT = u(88);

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

  const copyVersion = () => {
    m.api.copyText(m.version.full);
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

  if (split) {
    return (
      <View style={[styles.root, styles.row]}>
        <BrandBackground glow />
        <View
          style={[
            styles.column,
            { paddingTop: Math.max(insets.top, space.lg) },
          ]}
        >
          <View style={styles.backRow}>
            <Header title={t('SETTINGS_SETTINGS')} onBack={() => onClose?.()} />
          </View>
          <SectionRows
            devTools={m.env.devTools}
            selected={current}
            size="Small"
            onSelect={setSection}
          />
          <View style={styles.spacer} />
          <VersionRow version={versionText} onCopy={copyVersion} />
        </View>
        <ScrollView
          style={styles.pane}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.paneContent}
        >
          {body}
        </ScrollView>
        {report.modal}
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <BrandBackground glow />
      <View style={[styles.header, { paddingTop: insets.top }]}>
        <Header
          title={t(current ? sectionLabel(current) : 'SETTINGS_SETTINGS')}
          onBack={current ? () => setSection(null) : undefined}
        />
      </View>
      <View style={[styles.portrait, current && styles.portraitSection]}>
        {current ? (
          <ScrollView
            style={styles.flex}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.detailContent}
          >
            {body}
          </ScrollView>
        ) : (
          <View style={styles.flex}>
            <SectionRows
              devTools={m.env.devTools}
              size="Large"
              onSelect={setSection}
            />
            <View style={styles.spacer} />
            <View style={styles.rootVersion}>
              <VersionRow version={versionText} onCopy={copyVersion} />
            </View>
          </View>
        )}
      </View>
      {footer}
      {report.modal}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill },
  flex: { flex: 1 },
  spacer: { flex: 1 },
  header: { minHeight: HEADER_HEIGHT, justifyContent: 'flex-end' },
  portrait: { flex: 1, paddingHorizontal: space['2xl'] },
  /** Figma `Content`: 32 px under the header in a section, none under the root title. */
  portraitSection: { paddingTop: space.xl },
  detailContent: { flexGrow: 1, paddingBottom: space['2xl'] },
  rootVersion: { paddingBottom: space['64'], paddingLeft: u(1) },
  row: { flexDirection: 'row' },
  column: {
    width: u(188),
    marginLeft: u(60),
    paddingBottom: u(26),
  },
  backRow: {
    height: u(36),
    justifyContent: 'center',
    marginBottom: space['20'],
  },
  pane: { flex: 1, marginLeft: u(72), marginRight: u(55) },
  paneContent: { flexGrow: 1, paddingTop: u(55), paddingBottom: space['2xl'] },
});
