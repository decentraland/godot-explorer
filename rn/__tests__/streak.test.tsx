import { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import {
  Alert,
  Button,
  Dialog,
  StreakDialog,
  StreakPanel,
} from '@dcl/ui-native';
import { AddEmailSteps } from '../src/addEmail/AddEmailFlow';
import type { AddEmailPreview } from '../src/addEmail/AddEmailFlow';
import { closeAddEmail, emailLinked } from '../src/addEmail/store';
import { setCoreForTests } from '../src/core';
import { createMockCore } from '../src/core/mock';
import {
  DayState,
  StreakModalKind,
  type StreakModal,
  type StreakView,
} from '../src/core/native';
import {
  StreakApi,
  StreakApiProvider,
  StreakClaimResult,
} from '../src/streak/api';
import { streakCopy } from '../src/streak/copy';
import { StreakFlow, StreakModalView } from '../src/streak/StreakFlow';
import { StreakWidget } from '../src/streak/StreakWidget';
import {
  closeStreak,
  isStreakOpen,
  openStreak,
  takeLanding,
} from '../src/streak/store';

const trackScreen = jest.fn();
const trackClick = jest.fn();

const days = (states: DayState[]) =>
  states.map((state, i) => ({ reward: i === 2 || i === 6, state }));

const ROW = days([
  DayState.Completed,
  DayState.Completed,
  DayState.CurrentCompleted,
  DayState.Completed,
  DayState.Current,
  DayState.Empty,
  DayState.Empty,
]);

const CLAIM: StreakModal = {
  kind: StreakModalKind.ClaimCheckpoint,
  day: 5,
  days: ROW,
  completed: false,
  rewards: [{ day: 3, urn: 'urn:jacket' }],
  rewardsClaimed: false,
  claimable: [3],
};

function fakeApi(
  over: {
    view?: StreakView | null;
    landing?: StreakModal | null;
    claims?: StreakClaimResult[];
    guest?: boolean[];
  } = {},
) {
  const calls: string[] = [];
  const api: StreakApi = {
    view: () =>
      over.view === undefined
        ? { visible: true, days: ROW, completed: false, claimable: [3] }
        : over.view,
    modal: () => {
      calls.push('modal');
      return CLAIM;
    },
    landing: () => {
      calls.push('landing');
      return over.landing ?? null;
    },
    requeueLanding: () => {
      calls.push('requeue');
    },
    claim: async () => {
      calls.push('claim');
      return over.claims?.shift() ?? 'granted';
    },
    needsEmail: async () => over.guest?.shift() ?? false,
    thumbnails: async () => ({ 'urn:jacket': 'https://peer/jacket.png' }),
  };
  return { api, calls };
}

const mounted: ReactTestRenderer[] = [];

function mount(element: ReactElement) {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(element);
  });
  mounted.push(tree);
  return tree;
}

const flush = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });

const press = (tree: ReactTestRenderer, label: string) =>
  act(() => {
    tree.root
      .findAll(node => node.props.accessibilityLabel === label)[0]
      .props.onPress();
  });

let foreground: (state: string) => void = () => {};

beforeEach(() => {
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((
    _type: string,
    handler: (state: string) => void,
  ) => {
    foreground = handler;
    return { remove: jest.fn() };
  }) as never);
  trackScreen.mockClear();
  trackClick.mockClear();
  setCoreForTests({
    ...createMockCore({ signedIn: true }),
    trackScreen,
    trackClick,
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  mounted.splice(0).forEach(tree => act(() => tree.unmount()));
  takeLanding();
  closeStreak();
  closeAddEmail();
  setCoreForTests(undefined);
});

describe('Streak widget', () => {
  it('draws the row with the claim button and opens the modal from either', () => {
    const { api } = fakeApi();
    const tree = mount(
      <StreakApiProvider value={api}>
        <StreakWidget active={false} visit={0} />
      </StreakApiProvider>,
    );
    expect(tree.root.findByType(StreakPanel).props.days[2]).toEqual({
      reward: true,
      state: 'current-completed',
    });
    expect(tree.root.findByType(Button).props.label).toBe('Claim');
    act(() => tree.root.findByType(Button).props.onPress());
    expect(isStreakOpen()).toBe(true);
    expect(trackClick).toHaveBeenCalledWith(
      'CLAIM',
      'LOGIN_STREAK_WIDGET_SHOW',
      [],
    );
    act(() => closeStreak());
    press(tree, '7-day streak');
    expect(isStreakOpen()).toBe(true);
  });

  it('reads the streak again when the app comes back to the foreground', () => {
    const { api } = fakeApi();
    const view = jest.spyOn(api, 'view');
    const tree = mount(
      <StreakApiProvider value={api}>
        <StreakWidget active visit={0} />
      </StreakApiProvider>,
    );
    const before = view.mock.calls.length;
    act(() => foreground('active'));
    expect(view.mock.calls.length).toBeGreaterThan(before);
    act(() => tree.unmount());
  });

  it('is gone once the streak ended', () => {
    const { api } = fakeApi({
      view: { visible: false, days: ROW, completed: true, claimable: [] },
    });
    const tree = mount(
      <StreakApiProvider value={api}>
        <StreakWidget active visit={0} />
      </StreakApiProvider>,
    );
    expect(tree.toJSON()).toBeNull();
  });

  it('asks for the landing modal once per landing, and never as a backdrop', async () => {
    const backdrop = fakeApi({ landing: CLAIM });
    mount(
      <StreakApiProvider value={backdrop.api}>
        <StreakFlow api={backdrop.api} />
        <StreakWidget active={false} visit={0} />
      </StreakApiProvider>,
    );
    await flush();
    expect(backdrop.calls).not.toContain('landing');

    const live = fakeApi({ landing: CLAIM });
    const widget = (visit: number) => (
      <StreakApiProvider value={live.api}>
        <StreakFlow api={live.api} />
        <StreakWidget active visit={visit} />
      </StreakApiProvider>
    );
    const tree = mount(widget(0));
    await flush();
    expect(live.calls.filter(c => c === 'landing')).toHaveLength(1);
    expect(isStreakOpen()).toBe(true);
    expect(trackScreen).toHaveBeenCalledWith('LOGIN_STREAK_WIDGET_SHOW', []);
    act(() => closeStreak());
    await flush();
    expect(live.calls.filter(c => c === 'landing')).toHaveLength(1);
    act(() => tree.update(widget(1)));
    await flush();
    expect(live.calls.filter(c => c === 'landing')).toHaveLength(2);
  });
});

function dialog(api: StreakApi, modal = CLAIM) {
  const onUpgrade = jest.fn();
  const onDone = jest.fn();
  const tree = mount(
    <StreakModalView
      api={api}
      modal={modal}
      onUpgrade={onUpgrade}
      onDone={onDone}
    />,
  );
  return { tree, onUpgrade, onDone };
}

describe('Streak modal', () => {
  it('claims, then reads Claimed and closes on a tap anywhere', async () => {
    const { api, calls } = fakeApi();
    const { tree, onDone } = dialog(api);
    await flush();
    expect(trackScreen).toHaveBeenCalledWith('LOGIN_STREAK_COMPLETE_SHOW', []);
    expect(tree.root.findByType(StreakDialog).props.rewards).toEqual([
      { uri: 'https://peer/jacket.png' },
    ]);
    await act(async () => tree.root.findByType(Button).props.onPress());
    expect(calls).toContain('claim');
    const done = tree.root.findByType(StreakDialog).props;
    expect(done.button).toMatchObject({ label: 'CLAIMED', disabled: true });
    expect(done.rewardClaimed).toBe(true);
    expect(done.continueLabel).toBe('Tap to continue');
    press(tree, 'Tap to continue');
    expect(onDone).toHaveBeenCalled();
  });

  it('says why a claim failed and lets the player try again', async () => {
    const { api, calls } = fakeApi({ claims: ['network', 'failed'] });
    const { tree, onDone } = dialog(api);
    await flush();
    await act(async () => tree.root.findByType(Button).props.onPress());
    expect(tree.root.findByType(Alert).props).toMatchObject({
      lead: 'Reward claim failed.',
      message: 'Check your connection and try again.',
    });
    expect(tree.root.findByType(Button).props.label).toBe('Claim');
    await act(async () => tree.root.findByType(Button).props.onPress());
    expect(tree.root.findByType(Alert).props.message).toBe('Try again.');
    expect(calls.filter(c => c === 'claim')).toHaveLength(2);
    act(() => tree.root.findByType(StreakDialog).props.onRequestClose());
    expect(onDone).toHaveBeenCalled();
  });

  it('sends a guest to add an email instead of claiming', async () => {
    const { api, calls } = fakeApi({ guest: [true, true] });
    const { tree, onUpgrade } = dialog(api);
    await flush();
    expect(tree.root.findByType(StreakDialog).props.footerNote).toBe(
      'Finish setting up your account to claim your rewards.',
    );
    await act(async () => tree.root.findByType(Button).props.onPress());
    expect(onUpgrade).toHaveBeenCalled();
    expect(calls).not.toContain('claim');
  });

  it('closes with its acknowledgement, reported under 1.x names', async () => {
    const { api } = fakeApi();
    const { tree, onDone } = dialog(api, {
      ...CLAIM,
      kind: StreakModalKind.Progress,
      day: 2,
    });
    await flush();
    const button = tree.root.findByType(Button).props;
    expect(button).toMatchObject({ label: 'Got it', tone: 'secondary' });
    act(() => button.onPress());
    expect(trackClick).toHaveBeenCalledWith(
      'STREAK_CTA_GOT_IT',
      'LOGIN_STREAK_PROGRESS_SHOW',
      [],
    );
    expect(onDone).toHaveBeenCalled();
  });
});

// Runs the cancel first: #3586's store remembers an email linked earlier in the process.
describe('Streak flow', () => {
  it('brings it back unclaimed when the guest cancels', async () => {
    const { api, calls } = fakeApi({ guest: [true, true] });
    const tree = mount(<StreakFlow api={api} />);
    act(() => openStreak(CLAIM));
    await flush();
    await act(async () => tree.root.findByType(Button).props.onPress());
    expect(trackClick).not.toHaveBeenCalledWith(
      'UPGRADE_NOTICE_TAP',
      expect.anything(),
      expect.anything(),
    );
    act(() => closeAddEmail());
    await flush();
    expect(isStreakOpen()).toBe(true);
    expect(calls).not.toContain('claim');
    expect(tree.root.findByType(StreakDialog).props.button.label).toBe('Claim');
  });

  it('brings the modal back claiming once a guest added an email', async () => {
    const { api, calls } = fakeApi({ guest: [true, true, false] });
    const tree = mount(<StreakFlow api={api} />);
    act(() => openStreak(CLAIM));
    await flush();
    await act(async () => tree.root.findByType(Button).props.onPress());
    expect(isStreakOpen()).toBe(false);
    expect(tree.toJSON()).toBeNull();

    act(() => {
      emailLinked('name@email.com');
      closeAddEmail();
    });
    await flush();
    expect(isStreakOpen()).toBe(true);
    expect(calls).toContain('claim');
    expect(tree.root.findByType(StreakDialog).props.button.label).toBe(
      'CLAIMED',
    );
  });
});

describe('Streak landing', () => {
  it('goes back to the core when the host unmounts before it rendered', () => {
    const { api, calls } = fakeApi();
    const tree = mount(<StreakFlow api={api} />);
    act(() => {
      openStreak(CLAIM, false, true);
      tree.unmount();
    });
    expect(calls).toContain('requeue');
  });

  it('stays consumed once it rendered', async () => {
    const { api, calls } = fakeApi();
    const tree = mount(<StreakFlow api={api} />);
    act(() => openStreak(CLAIM, false, true));
    await flush();
    act(() => tree.unmount());
    expect(calls).not.toContain('requeue');
  });

  it('closes when the app enters a world', async () => {
    const { api } = fakeApi();
    setCoreForTests({
      ...createMockCore({ signedIn: true }),
      state: () => ({ tag: 'InWorld' }),
    } as never);
    mount(<StreakFlow api={api} />);
    act(() => openStreak(CLAIM));
    await flush();
    expect(isStreakOpen()).toBe(false);
  });
});

describe('Streak rewards', () => {
  it('keeps the thumbnail that resolved when the other one is missing', async () => {
    const { api } = fakeApi();
    const both = {
      ...CLAIM,
      rewards: [
        { day: 3, urn: 'urn:jacket' },
        { day: 7, urn: 'urn:missing' },
      ],
    };
    const { tree } = dialog(api, both);
    await flush();
    expect(tree.root.findByType(StreakDialog).props.rewards).toEqual([
      { uri: 'https://peer/jacket.png' },
    ]);
  });
});

describe('Add email from the streak', () => {
  it('titles the email step for the streak', () => {
    const api = {
      needsEmail: async () => true,
      sendCode: async () => null,
      verify: async () => null,
      claimReward: async () => 'granted' as const,
    };
    const titleOf = (source?: 'login_streak') =>
      mount(
        <AddEmailSteps
          api={api}
          reward={null}
          source={source}
          onDone={jest.fn()}
          preview={{ step: 'email', email: '' }}
        />,
      )
        .root.findAllByType(Dialog)
        .map(node => node.props.title)
        .find(title => title.includes('email') || title.includes('Account'));
    expect(titleOf()).toBe('Add my email');
    expect(titleOf('login_streak')).toBe(
      'Finish Account Setup to claim your reward',
    );
  });

  it('tags the account it creates with the streak as its source', async () => {
    const api = {
      needsEmail: async () => true,
      sendCode: async () => null,
      verify: async () => null,
      claimReward: async () => 'granted' as const,
    };
    const step = (preview: AddEmailPreview) =>
      mount(
        <AddEmailSteps
          api={api}
          reward={null}
          source="login_streak"
          onDone={jest.fn()}
          preview={preview}
        />,
      );
    const code = step({ step: 'code', email: 'name@email.com' }).root.findAll(
      node => typeof node.props.onSubmit === 'function',
    )[0];
    await act(async () => code.props.onSubmit('123456'));
    expect(trackScreen).toHaveBeenCalledWith(
      'AUTH_SUCCESS',
      expect.arrayContaining([expect.objectContaining({ key: 'source' })]),
    );
  });
});

describe('Streak copy', () => {
  const copy = (kind: StreakModalKind, day = 1, claimable = [3]) =>
    streakCopy({ ...CLAIM, kind, day, claimable });

  it('follows the modal the core picked', () => {
    expect(copy(StreakModalKind.Welcome)).toMatchObject({
      title: 'Light up your streak',
      highlight: 'unlock 2 rewards',
    });
    expect(copy(StreakModalKind.Progress, 1).title).toBe('1 day streak!');
    expect(copy(StreakModalKind.Progress, 2).title).toBe('2 days streak!');
    expect(copy(StreakModalKind.LastDay, 7).body).toBe(
      'Last day to unlock your final reward',
    );
    expect(copy(StreakModalKind.LostAfterCheckpoint).body).toContain('Day 3');
    expect(copy(StreakModalKind.ClaimCheckpoint).body).toBeUndefined();
    expect(copy(StreakModalKind.ClaimBoth)).toMatchObject({
      title: 'Complete!',
      lead: 'You made it!',
      body: 'Claim your rewards.',
    });
  });
});
