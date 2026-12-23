import { Linking, View } from 'react-native';
import { Alert, LinkRow, SectionTitle, space } from '@dcl/ui-native';
import { t } from '../i18n';
import { DISCORD_URL, helpUrl, legalLinks } from './links';
import { Group } from './rows';
import type { SettingsModel } from './useSettings';

export function HelpSection({
  m,
  onReportBug,
  openUrl = url => Linking.openURL(url),
}: {
  m: SettingsModel;
  onReportBug: () => void;
  openUrl?: (url: string) => unknown;
}) {
  const { api, env } = m;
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
          onPress={onReportBug}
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
    </View>
  );
}
