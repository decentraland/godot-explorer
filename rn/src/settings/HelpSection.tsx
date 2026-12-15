import { useRef, useState } from 'react';
import { Linking, useWindowDimensions, View } from 'react-native';
import { Alert, LinkRow } from '@dcl/ui-native';
import { t } from '../i18n';
import { BugReportModal } from '../menu/BugReportModal';
import { setOrientation } from '../platform/orientation';
import { DISCORD_URL, helpUrl, legalLinks } from './links';
import { Group, SectionCaption } from './rows';
import type { SettingsModel } from './useSettings';

export function HelpSection({
  m,
  openUrl = url => Linking.openURL(url),
}: {
  m: SettingsModel;
  openUrl?: (url: string) => unknown;
}) {
  const { api, env } = m;
  const { width, height } = useWindowDimensions();
  const [reporting, setReporting] = useState(false);
  const turned = useRef(false);
  // The form is drawn in portrait: Settings in the world's landscape turns for it, then back.
  const openReport = () => {
    turned.current = width > height;
    if (turned.current) {
      setOrientation('portrait');
    }
    setReporting(true);
  };
  const turnBack = () => {
    if (turned.current) {
      turned.current = false;
      setOrientation('landscape');
    }
  };
  const closeReport = () => {
    setReporting(false);
    turnBack();
  };
  return (
    <View>
      {env.deviceUnsupported && (
        <Group>
          <Alert
            background="translucent"
            message={t('MODAL_END_OF_DEVICE_SUPPORT_TITLE')}
          />
        </Group>
      )}
      <SectionCaption title={t('SETTINGS_SUPPORT_CAPS')} gap={1} />
      <Group gap={0} after={30}>
        <LinkRow
          height={42}
          inline
          label={t('SETTINGS_REPORT_BUG')}
          onPress={openReport}
        />
        <LinkRow
          height={42}
          inline
          external
          label={t('SETTINGS_REPORT_CONTENT')}
          onPress={() => {
            api.openReportContent();
          }}
        />
        <LinkRow
          height={42}
          inline
          external
          label={t('SETTINGS_HELP')}
          onPress={() => {
            openUrl(helpUrl());
          }}
        />
      </Group>
      <SectionCaption title={t('SETTINGS_COMMUNITY_CAPS')} gap={1} />
      <Group gap={0} after={30}>
        <LinkRow
          height={42}
          inline
          external
          label={t('SETTINGS_DISCORD')}
          onPress={() => {
            openUrl(DISCORD_URL);
          }}
        />
      </Group>
      <SectionCaption title={t('SETTINGS_LEGAL_CAPS')} gap={1} />
      <Group gap={0} after={30}>
        {legalLinks().map(link => (
          <LinkRow
            height={42}
            key={link.url}
            inline
            external
            label={t(link.label)}
            onPress={() => {
              openUrl(link.url);
            }}
          />
        ))}
      </Group>
      {reporting && (
        <BugReportModal
          capture={
            api.canCaptureScreenshot() ? api.captureScreenshot : undefined
          }
          onSubmit={form =>
            api.submitBugReport({
              category: form.category ?? '',
              description: form.description,
              screenshots: form.screenshots,
            })
          }
          onSent={turnBack}
          onClose={closeReport}
        />
      )}
    </View>
  );
}
