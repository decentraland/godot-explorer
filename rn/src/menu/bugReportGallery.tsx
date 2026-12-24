import { ReactElement, ReactNode } from 'react';
import { ImageSourcePropType, StyleSheet, View } from 'react-native';
import { BottomNav, BugReportDialog } from '@dcl/ui-native';
import { NavProvider } from '../app/NavProvider';
import { ApiProvider } from '../discover/ApiContext';
import { DiscoverScreen } from '../discover/DiscoverScreen';
import { createMockApi as createDiscoverMockApi } from '../discover/mockApi';
import { registerAlias, registerPreview } from '../gallery/registry';
import { createMockApi as createSettingsMockApi } from '../settings/mockApi';
import { SettingsScreen } from '../settings/SettingsScreen';
import { Backdrop } from './Backdrop';
import { bugReportIssueTypes, bugReportLabels } from './BugReportModal';
import { MOCK_NOW } from './mockData';

const noop = () => {};
const shot: ImageSourcePropType = require('../gallery/assets/modal-special-media.jpg');

/** Help & Support on a device the app no longer supports, as the ReportBug frames draw it. */
const help = () => (
  <SettingsScreen
    api={createSettingsMockApi({
      env: { deviceUnsupported: true, devBuild: false, devTools: false },
    })}
    initialSection="help"
    footer={<BottomNav active="settings" bottomInset={0} onChange={noop} />}
  />
);

/** Discover in portrait: the menu turns the world to portrait for the form. */
const discover = () => (
  <ApiProvider api={createDiscoverMockApi()}>
    <NavProvider>
      <DiscoverScreen onBack={noop} onJumpIn={noop} now={MOCK_NOW} />
    </NavProvider>
  </ApiProvider>
);

type Form = {
  issueType?: string;
  description?: string;
  shots?: number;
  open?: boolean;
  sent?: boolean;
  submitting?: boolean;
};

const form = (
  behind: () => ReactNode,
  {
    issueType,
    description = '',
    shots = 1,
    open = false,
    sent = false,
    submitting = false,
  }: Form,
) =>
  function Preview() {
    return (
      <View style={styles.fill}>
        {behind()}
        <BugReportDialog
          visible
          labels={bugReportLabels()}
          issueTypes={bugReportIssueTypes()}
          issueType={issueType ?? null}
          issueTypeOpen={open}
          onIssueTypeChange={noop}
          description={description}
          onDescriptionChange={noop}
          screenshots={Array.from({ length: shots }, () => shot)}
          onAddScreenshot={noop}
          onRemoveScreenshot={noop}
          submitting={submitting}
          sent={sent}
          onSubmit={noop}
          onRequestClose={noop}
        />
      </View>
    );
  };

const portrait = (id: string, title: string, render: () => ReactElement) =>
  registerPreview(id, {
    title: `Bug report: ${title}`,
    orientation: 'portrait',
    render,
    settleMs: 1500,
  });

const B = 'extra/report-bug';
const crash = { issueType: 'crash' };

registerAlias(
  `${B}-kebab__128-9561`,
  'menu__discover-menu-open__609-3721',
  'landscape',
  'The in-game menu kebab with Report bug',
);
portrait(`${B}-help__128-14910`, 'Help & Support (128:14910)', help);
portrait(
  `${B}-form__128-15039`,
  'empty, from Settings (128:15039)',
  form(help, {}),
);
portrait(
  `${B}-issue-open__128-15290`,
  'issue type open (128:15290)',
  form(help, { ...crash, open: true }),
);
portrait(
  `${B}-issue-set__135-7163`,
  'issue type set (135:7163)',
  form(help, crash),
);
portrait(
  `${B}-ready__135-7449`,
  'ready to submit (135:7449)',
  form(help, { ...crash, description: 'Crash' }),
);
portrait(
  `${B}-two-shots__135-7632`,
  'two screenshots and the + (135:7632 draws two, no +)',
  form(help, { ...crash, description: 'Crash', shots: 2 }),
);
portrait(
  `${B}-submitting__150-3536`,
  'sending, two screenshots and the + (150:3536)',
  form(help, { ...crash, description: 'Crash', shots: 2, submitting: true }),
);
portrait(
  `${B}-no-shots`,
  'outside a world, one + tile',
  form(help, { ...crash, description: 'Crash', shots: 0 }),
);
portrait(
  `${B}-atlas-one-shot__43-3943`,
  'ATLAS: one screenshot and one + (43:3943)',
  form(help, { shots: 1 }),
);
registerAlias(
  `${B}-atlas-one-shot__43-4648`,
  `${B}-atlas-one-shot__43-3943`,
  'portrait',
  'ATLAS state 43:4648 repeats 43:3943',
);
portrait(
  `${B}-atlas-three-shots__43-4755`,
  'ATLAS: three screenshots, the row scrolls, no + (43:4755)',
  form(help, { shots: 3 }),
);
portrait(
  `${B}-sent__135-7827`,
  'sent, from Settings (135:7827)',
  form(help, { ...crash, sent: true }),
);
portrait(
  `${B}-menu__128-12220`,
  'from the menu (128:12220)',
  form(discover, { ...crash, description: 'Crash.' }),
);
portrait(
  `${B}-shot-removed__128-14453`,
  'screenshot removed (128:14453)',
  form(discover, { ...crash, description: 'Crash.', shots: 0 }),
);
registerPreview(`${B}-sent-landscape__128-5394`, {
  title: 'Bug report: sent, from the menu (128:5394)',
  orientation: 'landscape',
  render: form(() => <Backdrop pad={false}>{null}</Backdrop>, { sent: true }),
  settleMs: 600,
});
['128-4848', '128-5125'].forEach(node =>
  registerAlias(
    `${B}-photo-picker__${node}`,
    `${B}-ready__135-7449`,
    'portrait',
    'OS photo picker over the form: + opens it (the system draws it, not the app)',
  ),
);

const styles = StyleSheet.create({ fill: { flex: 1 } });
