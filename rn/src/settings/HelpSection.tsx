import { useRef, useState } from 'react';
import { Linking, useWindowDimensions, View } from 'react-native';
import { Alert, LinkRow, SectionTitle, space } from '@dcl/ui-native';
import { t } from '../i18n';
import { BugReportModal } from '../menu/BugReportModal';
import { setOrientation } from '../platform/orientation';
import { DISCORD_URL, helpUrl, legalLinks } from './links';
import { Group } from './rows';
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
      <SectionTitle
        title={t('SETTINGS_SUPPORT_CAPS')}
        spaceAfter={space.none}
      />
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
      <SectionTitle
        title={t('SETTINGS_COMMUNITY_CAPS')}
        spaceAfter={space.none}
      />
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
      <SectionTitle title={t('SETTINGS_LEGAL_CAPS')} spaceAfter={space.none} />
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
