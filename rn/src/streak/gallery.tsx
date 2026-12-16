import { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { BottomNav, u } from '@dcl/ui-native';
import { AddEmailPreview, AddEmailSteps } from '../addEmail/AddEmailFlow';
import { AddEmailApi, REWARD_CAMPAIGN } from '../addEmail/api';
import { NavProvider } from '../app/NavProvider';
import {
  DayState,
  StreakModalKind,
  type StreakDay,
  type StreakModal,
} from '../core/native';
import { ApiProvider } from '../discover/ApiContext';
import { DiscoverScreen } from '../discover/DiscoverScreen';
import { createMockApi } from '../discover/mockApi';
import { MOCK_NOW, placeById } from '../discover/mockData';
import { behindSheet } from '../discover/SheetShell';
import { registerPreview } from '../gallery/registry';
import { StreakApi, StreakApiProvider } from './api';
import { StreakModalView, StreakPreview } from './StreakFlow';

const noop = () => {};
// Figma draws the rewards with a sample item; the app shows the wearable's thumbnail.
const item = require('../assets/claim-reward.webp');
const nav = <BottomNav active="explore" bottomInset={u(13)} onChange={noop} />;
const JACKET =
  'urn:decentraland:matic:collections-v2:0x1deef521ef44172a0dfdce268e30751f05510ca8:1';
const HELMET =
  'urn:decentraland:matic:collections-v2:0x1deef521ef44172a0dfdce268e30751f05510ca8:0';

const STATES: Record<string, DayState> = {
  e: DayState.Empty,
  c: DayState.Current,
  x: DayState.Completed,
  g: DayState.CurrentCompleted,
  k: DayState.Claimed,
  K: DayState.CompletedClaimed,
};

/** A row from one letter per day: `e`mpty, `c`urrent, done (`x`), `g`lowing, claimed (`k`, `K`). */
const row = (spec: string): StreakDay[] =>
  [...spec].map((letter, i) => ({
    reward: i === 2 || i === 6,
    state: STATES[letter],
  }));

const api = (days: string, claimable: number[] = []): StreakApi => ({
  view: () => ({
    visible: true,
    days: row(days),
    completed: days.includes('K'),
    claimable,
  }),
  modal: () => null,
  landing: () => null,
  claim: async () => 'granted',
  needsEmail: async () => false,
  thumbnails: async () => ({}),
});

function discover(days: string, claimable: number[] = [], guest = false) {
  return (
    <StreakApiProvider value={api(days, claimable)}>
      <ApiProvider api={createMockApi({ guest })}>
        <NavProvider>
          <DiscoverScreen
            footer={nav}
            onJumpIn={noop}
            played={[placeById('sample')!]}
            now={MOCK_NOW}
          />
        </NavProvider>
      </ApiProvider>
    </StreakApiProvider>
  );
}

function add(
  name: string,
  node: string,
  title: string,
  render: () => ReactNode,
) {
  registerPreview(`extra/streak__${name}__${node.replace(':', '-')}`, {
    title: `Login streak: ${title}`,
    orientation: 'portrait',
    settleMs: 1500,
    notes: `Figma 7-Day-Streak (SKoahICmYk21D8GKErKxYK), HiFi, frame ${node}.`,
    render: () => <>{render()}</>,
  });
}

const widget = (
  name: string,
  node: string,
  title: string,
  days: string,
  claimable: number[] = [],
  guest = false,
) => add(name, node, title, () => discover(days, claimable, guest));

widget('widget-discover', '345:25997', 'widget, day 1 not played', 'ceeeeee');
widget(
  'widget-discover-complete',
  '345:25563',
  'widget, day 1 played',
  'xeeeeee',
);
widget('widget-discover-d2', '87:18896', 'widget, day 2 played', 'xxeeeee');
widget(
  'widget-discover-d5',
  '349:43222',
  'widget, day 5 not played',
  'xxkxcee',
);
widget(
  'widget-discover-d5-complete',
  '349:42777',
  'widget, day 5 played',
  'xxkxxee',
);
widget(
  'widget-discover-d7',
  '349:44891',
  'widget, day 7 not played',
  'xxkxxxc',
);
widget(
  'widget-discover-d7-claim',
  '349:45984',
  'widget, day 7 to claim',
  'xxkxxxg',
  [7],
);
widget(
  'widget-discover-completed',
  '349:47178',
  'widget, streak completed',
  'xxKxxxK',
);
widget(
  'widget-discover-claimpendient',
  '349:49172',
  'widget, day 3 still to claim',
  'xxgxcee',
  [3],
);
widget(
  'widget-discover-claimpendient-claimed',
  '349:48702',
  'widget, day 3 claimed late',
  'xxkxcee',
);
widget(
  'd7-streak-discover-2claims',
  '269:21794',
  'widget, both rewards to claim',
  'xxgxxxg',
  [3, 7],
);
widget(
  'completed-claimed',
  '272:23994',
  'widget, both rewards claimed',
  'xxKxxxK',
);
widget(
  'widget-discover-guest',
  '352:53335',
  'widget, guest with day 3 to claim',
  'xxgeeee',
  [3],
  true,
);

const modal = (
  kind: StreakModalKind,
  day: number,
  days: string,
  rewards: number[] = [3],
  claimable: number[] = [],
): StreakModal => ({
  kind,
  day,
  days: row(days),
  completed: days.includes('K'),
  rewards: rewards.map(d => ({ day: d, urn: d === 3 ? JACKET : HELMET })),
  rewardsClaimed: false,
  claimable,
});

const dialog = (
  name: string,
  node: string,
  title: string,
  data: StreakModal,
  preview: StreakPreview = {},
) =>
  add(name, node, title, () => (
    <>
      <View style={[StyleSheet.absoluteFill, behindSheet]}>
        {discover('xeeeeee', [], preview.guest)}
      </View>
      <StreakModalView
        api={api('xeeeeee')}
        modal={data}
        onUpgrade={noop}
        onDone={noop}
        preview={{ art: data.rewards.map(() => item), ...preview }}
      />
    </>
  ));

const W = StreakModalKind;
dialog(
  'welcome-streak',
  '345:26433',
  'welcome',
  modal(W.Welcome, 1, 'ceeeeee'),
);
dialog(
  'welcome-streak-guest',
  '345:29662',
  'welcome, guest',
  modal(W.Welcome, 1, 'ceeeeee'),
  { guest: true },
);
dialog(
  'd2-streak',
  '345:32391',
  'day 2 not played, guest',
  modal(W.Progress, 2, 'xceeeee'),
  { guest: true },
);
dialog(
  'd5-streak',
  '349:43670',
  'day 5 played',
  modal(W.ProgressFinal, 5, 'xxkxcee', [7]),
);
dialog(
  'd7-streak',
  '349:44268',
  'day 7 not played',
  modal(W.LastDay, 7, 'xxkxxxc', [7]),
);
dialog(
  'd7-streak-guest',
  '349:47648',
  'day 7 not played, guest',
  modal(W.LastDay, 7, 'xxkxxxc', [7]),
  { guest: true },
);
dialog(
  'd7-streak-claim',
  '349:45336',
  'day 7 to claim',
  modal(W.ClaimFinal, 7, 'xxkxxxg', [7], [7]),
);
dialog(
  'd7-streak-claimed',
  '349:46435',
  'day 7 claimed',
  modal(W.ClaimFinal, 7, 'xxKxxxK', [7]),
  { claim: 'claimed' },
);
dialog(
  'd3-streak-guest',
  '352:51245',
  'day 3 to claim, guest',
  modal(W.ClaimCheckpoint, 3, 'xxgeeee', [3], [3]),
  { guest: true },
);
dialog(
  'd3-streak-guest-claiming',
  '352:55409',
  'day 3 claiming, guest back from adding an email',
  modal(W.ClaimCheckpoint, 3, 'xxgeeee', [3], [3]),
  { claim: 'loading', guest: true },
);
dialog(
  'd3-streak-guest-claimed',
  '352:55864',
  'day 3 claimed, guest',
  modal(W.ClaimCheckpoint, 3, 'xxkeeee', [3], [3]),
  { claim: 'claimed', guest: true },
);
dialog(
  'd3-streak-claiming',
  '352:67181',
  'day 3 claiming',
  modal(W.ClaimCheckpoint, 4, 'xxgxeee', [3], [3]),
  { claim: 'loading' },
);
dialog(
  'd3-streak-claimed',
  '352:68248',
  'day 3 claimed',
  modal(W.ClaimCheckpoint, 4, 'xxkxeee', [3], [3]),
  { claim: 'claimed' },
);
dialog(
  'd3-streak-error',
  '352:69666',
  'day 3 claim failed',
  modal(W.ClaimCheckpoint, 4, 'xxgxeee', [3], [3]),
  { error: 'failed' },
);
dialog(
  'd3-streak-error-connection',
  '352:70294',
  'day 3 claim failed, connection',
  modal(W.ClaimCheckpoint, 4, 'xxgxeee', [3], [3]),
  { error: 'network' },
);
dialog(
  'missed-a-day-1-2-3',
  '352:63366',
  'missed a day before day 3',
  modal(W.Lost, 1, 'ceeeeee'),
);
dialog(
  'missed-a-day-4-5-6-7',
  '352:63940',
  'missed a day after day 3',
  modal(W.LostAfterCheckpoint, 4, 'xxkceee', [7]),
);
dialog(
  'missed-a-day-1-2-3-guest',
  '352:64560',
  'missed a day before day 3, guest',
  modal(W.Lost, 1, 'ceeeeee'),
  { guest: true },
);
dialog(
  'missed-a-day-4-5-6-7-guest',
  '352:66085',
  'missed a day after day 3, guest',
  modal(W.LostAfterCheckpoint, 4, 'xxkceee', [7]),
  { guest: true },
);
dialog(
  'd7-streak-2claims',
  '352:70929',
  'both rewards to claim',
  modal(W.ClaimBoth, 7, 'xxgxxxg', [3, 7], [3, 7]),
);
dialog(
  'claiming',
  '352:71653',
  'both rewards claiming',
  modal(W.ClaimBoth, 7, 'xxgxxxg', [3, 7], [3, 7]),
  { claim: 'loading' },
);
dialog(
  'claimed',
  '352:72299',
  'both rewards claimed',
  modal(W.ClaimBoth, 7, 'xxKxxxK', [3, 7], [3, 7]),
  { claim: 'claimed' },
);

const addEmailApi: AddEmailApi = {
  needsEmail: async () => true,
  sendCode: async () => null,
  verify: async () => null,
  claimReward: async () => 'granted',
};

/** #3586's dialogs as the guest's claim opens them over Discover. */
const addEmail = (
  name: string,
  node: string,
  title: string,
  preview: AddEmailPreview,
) =>
  add(name, node, title, () => (
    <>
      <View style={[StyleSheet.absoluteFill, behindSheet]}>
        {discover('xxgeeee', [3], true)}
      </View>
      <AddEmailSteps
        api={addEmailApi}
        reward={REWARD_CAMPAIGN}
        source="login_streak"
        onDone={noop}
        preview={preview}
      />
    </>
  ));

addEmail('d3-streak-add-email', '352:53792', 'guest claim opens add email', {
  step: 'email',
});
addEmail('otp-claimed', '352:54369', 'guest email reward claimed', {
  step: 'claim',
  claim: 'claimed',
});
