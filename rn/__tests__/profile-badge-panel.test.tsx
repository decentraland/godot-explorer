import { Image, StyleSheet } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { BadgeDCL, BadgeProfileRow, PillButton } from '@dcl/ui-native';
import { ProfileLandscape } from '../src/profile/ProfileLandscape';
import { MOCK_PROFILE } from '../src/profile/mockData';
import { trackEvent } from '../src/analytics';

jest.mock('../src/analytics', () => ({ trackEvent: jest.fn() }));
const address = `0x${'ab'.repeat(20)}`;
const badge = {
  id: 'one',
  name: 'First',
  category: 'Explorer',
  description: 'Description',
  assets: { '2d': { normal: 'one.png' } },
  completedAt: 1764937632579,
  progress: { stepsDone: 1, nextStepsTarget: null },
};
const response = (data: unknown) =>
  ({ ok: true, json: async () => ({ data }) } as Response);
let tree: ReactTestRenderer;
const jump = jest.fn();
const mount = async (own: boolean) => {
  await act(async () => {
    tree = create(
      <ProfileLandscape
        profile={{ ...MOCK_PROFILE, address }}
        avatarVisible={false}
        onClose={jest.fn()}
        onEdit={own ? jest.fn() : undefined}
        onJump={jump}
        onCopyAddress={jest.fn()}
      />,
    );
  });
  const tabs = tree.root.findAll(
    n =>
      n.props.accessibilityRole === 'tab' &&
      typeof n.props.onPress === 'function',
  );
  await act(async () => tabs[tabs.length - 1].props.onPress());
};

afterEach(() => {
  act(() => tree?.unmount());
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

it.each([true, false])(
  'opens All, keeps locked art dim after selecting it, and scopes shelf to own=%s',
  async own => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        response({
          achieved: [badge],
          notAchieved: [{ ...badge, id: 'two', name: 'Second' }],
        }),
      )
      .mockResolvedValueOnce(response([]));
    await mount(own);
    expect(trackEvent).toHaveBeenCalledWith('badges_tab_opened', { own });
    expect(tree.root.findAllByType(BadgeProfileRow)).toHaveLength(own ? 6 : 0);
    const [first, locked] = tree.root.findAllByType(BadgeDCL);
    expect(first.props.state).toBe('selected');
    act(() => locked.props.onPress());
    expect(locked.props.state).toBe('selected');
    expect(
      StyleSheet.flatten(locked.findByType(Image).props.style).opacity,
    ).toBeLessThan(1);
    expect(trackEvent).toHaveBeenCalledWith('badge_ui_click', {
      badge: 'two',
      category: 'All',
      own,
    });
  },
);

it('passes the selected scene to Jump In and records the remote click', async () => {
  const scene = {
    ...badge,
    category: 'Scene',
    scene: { owner: { kind: 'land', key: '-3,7' } },
  };
  jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(response({ achieved: [scene], notAchieved: [] }))
    .mockResolvedValueOnce(response([]))
    .mockResolvedValueOnce(response({ badges: [] }))
    .mockResolvedValueOnce(
      response([{ id: 'plaza', title: 'Plaza', base_position: '-3,7' }]),
    );
  await mount(false);
  const chips = tree.root.findAllByType(PillButton);
  await act(async () => chips[chips.length - 1].props.onPress());
  const button = tree.root.findAll(
    n =>
      n.props.accessibilityLabel?.toLowerCase() === 'jump in' &&
      !!n.props.onPress,
  )[0];
  act(() => button.props.onPress());
  expect(jump).toHaveBeenCalledWith(
    expect.objectContaining({ id: 'plaza', x: -3, y: 7 }),
  );
  expect(trackEvent).toHaveBeenCalledWith('badge_ui_click', {
    action: 'jump_in',
    scene: '-3,7',
    own: false,
  });
});
