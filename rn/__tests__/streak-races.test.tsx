import { ReactElement } from 'react';
import { AppState } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { Button } from '@dcl/ui-native';
import { setCoreForTests } from '../src/core';
import { createMockCore } from '../src/core/mock';
import {
  DayState,
  StreakModalKind,
  type StreakModal,
  type StreakView,
} from '../src/core/native';
import { StreakApi, StreakApiProvider } from '../src/streak/api';
import { StreakFlow } from '../src/streak/StreakFlow';
import { StreakWidget } from '../src/streak/StreakWidget';
import {
  closeStreak,
  isStreakOpen,
  takeLanding,
  useStreakLanded,
} from '../src/streak/store';

let mockTag = 'SignedIn';
jest.mock('../src/core/useCoreState', () => ({
  useCoreState: () => ({ tag: mockTag }),
}));

const days = (states: DayState[]) =>
  states.map((state, i) => ({ reward: i === 2 || i === 6, state }));
const ROW = days([
  DayState.Completed,
  DayState.Completed,
  DayState.CurrentCompleted,
  DayState.Current,
  DayState.Empty,
  DayState.Empty,
  DayState.Empty,
]);
const CLAIM: StreakModal = {
  kind: StreakModalKind.ClaimCheckpoint,
  day: 3,
  days: ROW,
  completed: false,
  rewards: [{ day: 3, urn: 'urn:jacket' }],
  rewardsClaimed: false,
  claimable: [3],
};

function fakeApi(landing: StreakModal | null = null) {
  const calls: string[] = [];
  let claimable = [3];
  const api: StreakApi = {
    view: (): StreakView => {
      calls.push('view');
      return { visible: true, days: ROW, completed: false, claimable };
    },
    modal: () => ({ ...CLAIM, claimable }),
    landing: () => {
      calls.push('landing');
      return landing;
    },
    requeueLanding: () => {
      calls.push('requeue');
    },
    claim: async () => {
      claimable = [];
      return 'granted';
    },
    needsEmail: async () => false,
    thumbnails: async () => ({}),
  };
  return { api, calls };
}

const mounted: ReactTestRenderer[] = [];
const page = (api: StreakApi, active = true): ReactElement => (
  <StreakApiProvider value={api}>
    <StreakFlow api={api} />
    <StreakWidget active={active} visit={0} />
  </StreakApiProvider>
);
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

beforeEach(() => {
  mockTag = 'SignedIn';
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((() => ({ remove: jest.fn() })) as never);
  setCoreForTests({ ...createMockCore({ signedIn: true }) });
});

afterEach(() => {
  jest.restoreAllMocks();
  mounted.splice(0).forEach(tree => act(() => tree.unmount()));
  takeLanding();
  closeStreak();
  setCoreForTests(undefined);
});

describe('Streak races', () => {
  it('opens from the widget even while the core state still reads as a world', async () => {
    const { api } = fakeApi();
    mockTag = 'InWorld';
    const tree = mount(page(api));
    await flush();
    act(() => tree.root.findByType(Button).props.onPress());
    await flush();
    expect(isStreakOpen()).toBe(true);
  });

  it('closes the modal when the state moves into a world', async () => {
    const { api } = fakeApi();
    const tree = mount(page(api));
    act(() => tree.root.findByType(Button).props.onPress());
    await flush();
    expect(isStreakOpen()).toBe(true);
    mockTag = 'Loading';
    act(() => tree.update(page(api)));
    expect(isStreakOpen()).toBe(false);
  });

  it('keeps the landing for Discover instead of taking it while a world is up', async () => {
    const { api, calls } = fakeApi(CLAIM);
    mockTag = 'InWorld';
    const tree = mount(page(api));
    await flush();
    expect(calls).not.toContain('landing');
    expect(calls).not.toContain('requeue');
    mockTag = 'SignedIn';
    act(() => tree.update(page(api)));
    await flush();
    expect(calls).toContain('landing');
    expect(isStreakOpen()).toBe(true);
  });

  it('does not keep a landing pending once Discover is gone', () => {
    const { api } = fakeApi(CLAIM);
    let landed = false;
    function Probe() {
      landed = useStreakLanded();
      return null;
    }
    const widget = mount(
      <StreakApiProvider value={api}>
        <StreakWidget active visit={0} />
        <Probe />
      </StreakApiProvider>,
    );
    expect(landed).toBe(true);
    act(() => widget.update(<Probe />));
    expect(landed).toBe(false);
  });

  it('draws the claim result on the widget while the modal is still open', async () => {
    const { api } = fakeApi();
    const tree = mount(page(api, false));
    act(() => tree.root.findAllByType(Button)[0].props.onPress());
    await flush();
    const claimInModal = () =>
      tree.root
        .findAllByType(Button)
        .find(
          button =>
            button.props.tone === 'claim' && button.props.label === 'Claim',
        );
    await act(async () => claimInModal()?.props.onPress());
    await flush();
    expect(isStreakOpen()).toBe(true);
    const widgetClaims = tree.root
      .findAllByType(Button)
      .filter(button => button.props.label === 'Claim');
    expect(widgetClaims).toHaveLength(0);
  });
});
