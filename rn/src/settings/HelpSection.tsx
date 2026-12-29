import { Linking, View } from 'react-native';
import { Alert, LinkRow, space } from '@dcl/ui-native';
import { t } from '../i18n';
import { useSplitLayout } from './format';
import { DISCORD_URL, helpUrl, legalLinks } from './links';
import { Group, SectionCaption } from './rows';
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
  const split = useSplitLayout();
  const rowHeight = split ? 36 : 42;
  const after = split ? 14 : 30;
  return (
    <View style={{ paddingTop: split ? space['3xs'] : space['10'] }}>
      {env.deviceUnsupported && (
        <Group after={34}>
          <Alert
            background="translucent"
            message={t('MODAL_END_OF_DEVICE_SUPPORT_TITLE')}
          />
        </Group>
      )}
      <SectionCaption title={t('SETTINGS_SUPPORT_CAPS')} gap={split ? 4 : 1} />
      <Group gap={0} after={after}>
        <LinkRow
          height={rowHeight}
          inline
          label={t('SETTINGS_REPORT_BUG')}
          onPress={onReportBug}
        />
        <LinkRow
          height={rowHeight}
          inline
          external
          label={t('SETTINGS_REPORT_CONTENT')}
          onPress={() => {
            api.openReportContent();
          }}
        />
        <LinkRow
          height={rowHeight}
          inline
          external
          label={t('SETTINGS_HELP')}
          onPress={() => {
            openUrl(helpUrl());
          }}
        />
      </Group>
      <SectionCaption
        title={t('SETTINGS_COMMUNITY_CAPS')}
        gap={split ? 4 : 1}
      />
      <Group gap={0} after={after}>
        <LinkRow
          height={rowHeight}
          inline
          external
          label={t('SETTINGS_DISCORD')}
          onPress={() => {
            openUrl(DISCORD_URL);
          }}
        />
      </Group>
      <SectionCaption title={t('SETTINGS_LEGAL_CAPS')} gap={split ? 4 : 1} />
      <Group gap={0} after={after}>
        {legalLinks().map(link => (
          <LinkRow
            height={rowHeight}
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
