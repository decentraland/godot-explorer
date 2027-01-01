import { ReactElement, useReducer } from 'react';
import { BackHandler } from 'react-native';
import { act, create, ReactTestInstance } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { getPreview, previewIds } from '../src/gallery/registry';
import '../src/menu/gallery';
import { setCoreForTests } from '../src/core';
import { createMockCore } from '../src/core/mock';
import { Control_Tags, PropertyValue } from '../src/core/native';
import { registerModalApi } from '../src/modals/bridge';
import type { ModalSpec } from '../src/modals/ModalProvider';
import { MenuDrawer } from '../src/menu/MenuDrawer';
import { setMenuApi } from '../src/menu/api';
import {
  closeMenu,
  openMenu,
  openNotification,
  resetDrawerForTests,
} from '../src/menu/drawerState';
import { createMockApi } from '../src/menu/mockApi';
import {
  mockFeatured,
  mockFriends,
  mockNearby,
  mockNotifications,
  mockRequests,
  mockSocial,
} from '../src/menu/mockData';
import { socialReducer, type SocialState } from '../src/menu/social';
import { SocialPanel } from '../src/menu/SocialPanel';
import '../src/menu/register';
import { getScreen } from '../src/app/registry';
import { NavProvider, useNav } from '../src/app/NavProvider';
import { Shell } from '../src/app/Shell';
import { registerScreen } from '../src/app/registry';
import { useAppWiring } from '../src/app/wiring';
import { emitIntent } from '../src/hud/hudSignals';
import { t } from '../src/i18n';
import { ApiProvider } from '../src/discover/ApiContext';
import { createMockApi as createDiscoverMockApi } from '../src/discover/mockApi';
import { shareScene } from '../src/menu/share';
import { ScrollView, Share, Text, TextInput } from 'react-native';
import { Dialog, Dropdown, FriendRow } from '@dcl/ui-native';

jest.mock('../src/world/WorldScreen', () => ({ WorldScreen: () => null }));
jest.mock('../src/ftue/TutorialLayer', () => ({ TutorialLayer: () => null }));
jest.mock('../src/platform/orientation', () => ({
  ...jest.requireActual('../src/platform/orientation'),
  setOrientation: jest.fn(),
}));
const { setOrientation } = jest.requireMock('../src/platform/orientation');

const enterWorld = jest.fn();

const metrics = {
  frame: { x: 0, y: 0, width: 800, height: 360 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const wrap = (el: ReactElement) => (
  <SafeAreaProvider initialMetrics={metrics}>{el}</SafeAreaProvider>
);

function mount(el: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(wrap(el));
  });
  return tree;
}

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
  });

const json = (tree: ReturnType<typeof create>) => JSON.stringify(tree.toJSON());

function press(tree: ReturnType<typeof create>, label: string) {
  const node = tree.root
    .findAll(
      (n: ReactTestInstance) =>
        n.props.accessibilityLabel === label &&
        typeof n.props.onPress === 'function',
    )
    .shift();
  if (!node) {
    throw new Error(`no pressable "${label}"`);
  }
  act(() => node.props.onPress());
}

describe('menu previews', () => {
  const ids = previewIds().filter(
    id =>
      id.startsWith('menu__') ||
      id.startsWith('extra/menu-') ||
      id.startsWith('extra/report-bug'),
  );

  it('registers the menu states', () => {
    expect(ids.length).toBeGreaterThanOrEqual(40);
  });

  it.each(ids)('%s renders', async id => {
    const tree = mount(getPreview(id)!.render());
    await settle();
    expect(json(tree).length).toBeGreaterThan(100);
    act(() => tree.unmount());
  });

  it('shows the specific states', async () => {
    const text = async (id: string) => {
      const tree = mount(getPreview(id)!.render());
      await settle();
      const out = json(tree);
      act(() => tree.unmount());
      return out;
    };
    expect(await text('menu__social__1787-9577')).toContain('Online');
    expect(await text('menu__social__1787-9505')).toContain('No friends yet');
    expect(await text('menu__social-request__1787-9528')).toContain(
      'No requests yet',
    );
    expect(await text('menu__social-nearby__1787-9551')).toContain(
      'No one nearby',
    );
    expect(await text('menu__social-nearby__1787-9477')).toContain(
      'ADD FRIEND',
    );
    expect(await text('menu__notifications__1787-11384')).toContain('READ ALL');
    expect(await text('extra/menu-notifications-guest')).toContain(
      'Sign in to get notifications!',
    );
    expect(await text('extra/menu-notifications-empty')).toContain(
      'No notifications yet',
    );
    expect(await text('menu__discover-event-set__1525-5303')).toContain(
      'REMINDER SET',
    );
    expect(await text('menu__discover-event-reminder__1525-5237')).toContain(
      'REMIND ME',
    );
    expect(await text('extra/menu-event-guest')).toContain(
      'SIGN IN TO USE REMINDERS',
    );
    expect(await text('extra/report-bug-sent__135-7827')).toContain(
      'Bug Report Submitted!',
    );
  });
});

describe('MenuDrawer', () => {
  beforeEach(() => {
    resetDrawerForTests();
    setMenuApi(createMockApi());
    enterWorld.mockClear();
    setCoreForTests({ ...createMockCore(), enterWorld });
  });
  afterAll(() => {
    setMenuApi(null);
    setCoreForTests(undefined);
  });

  it('renders nothing while closed', () => {
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    expect(json(tree)).not.toContain('Social');
  });

  it('opens on Discover, loads the scene and closes on a world tap', async () => {
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    act(() => openMenu('discover'));
    await settle();
    expect(json(tree)).toContain('Genesis Plaza PlazaPlaza');
    press(tree, 'Close');
    expect(json(tree)).not.toContain('Genesis Plaza PlazaPlaza');
  });

  it('leaves the drawer for the fullscreen pages', async () => {
    const navigate = jest.fn();
    const tree = mount(<MenuDrawer navigate={navigate} />);
    act(() => openMenu('discover'));
    await settle();
    press(tree, 'Settings');
    expect(navigate).toHaveBeenCalledWith('settings');
    act(() => openMenu('discover'));
    press(tree, 'Backpack');
    expect(navigate).toHaveBeenCalledWith('backpack');
    act(() => closeMenu());
  });

  it('has no Profile entry and ends the rail with Exit', async () => {
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    act(() => openMenu('discover'));
    await settle();
    const labels = tree.root
      .findAll(n => n.props.accessibilityRole === 'tab')
      .map(n => n.props.accessibilityLabel);
    expect([...new Set(labels)]).toEqual([
      'Discover',
      'Social',
      'Notifications',
      'Backpack',
      'Settings',
      'Exit',
    ]);
  });

  it('closes the menu when the rail icon of the open panel is tapped', async () => {
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    for (const [section, label, marker] of [
      ['social', 'Social', 'FRIENDS'],
      ['discover', 'Discover', 'Featured'],
      ['notifications', 'Notifications', 'READ ALL'],
    ] as const) {
      act(() => openMenu(section));
      await settle();
      expect(json(tree)).toContain(marker);
      press(tree, label);
      expect(json(tree)).not.toContain(marker);
    }
  });

  it('switches panel, without closing, when another rail icon is tapped', async () => {
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    act(() => openMenu('social'));
    await settle();
    press(tree, 'Discover');
    await settle();
    expect(json(tree)).toContain('Featured');
    act(() => closeMenu());
  });

  it('jumps in from the place modal by entering the place', async () => {
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    act(() => openMenu('discover'));
    await settle();
    press(tree, 'Genesis Plaza');
    press(tree, 'JUMP IN');
    await settle();
    expect(enterWorld).toHaveBeenCalledWith({
      realm: undefined,
      parcel: { x: 0, y: 0 },
    });
  });

  it('shows a card modal alone, and closing it closes the menu', async () => {
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    act(() => openMenu('discover'));
    await settle();
    press(tree, 'Genesis Plaza');
    expect(json(tree)).toContain('JUMP IN');
    expect(json(tree)).not.toContain('Settings');
    press(tree, t('MENU_CLOSE'));
    expect(json(tree)).not.toContain('JUMP IN');
    expect(json(tree)).not.toContain('Settings');
  });

  it("handles a toast's notification as a tap on its row", async () => {
    const api = createMockApi();
    const markRead = jest.spyOn(api, 'markRead');
    setMenuApi(api);
    const navigate = jest.fn();
    const tree = mount(<MenuDrawer navigate={navigate} />);
    const request = mockNotifications.find(
      n => n.type === 'friendship_request',
    )!;
    act(() => openNotification(request));
    await settle();
    expect(json(tree)).toContain('"accessibilityLabel":"Received"');
    expect(markRead).toHaveBeenCalledWith(request.id);

    act(() => closeMenu());
    const reward = mockNotifications.find(n => n.type === 'reward')!;
    act(() => openNotification(reward));
    await settle();
    expect(navigate).toHaveBeenCalledWith('backpack');
    expect(markRead).toHaveBeenCalledWith(reward.id);
  });

  it('accepts a friend request and marks notifications read', async () => {
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    act(() => openMenu('social'));
    await settle();
    press(tree, 'REQUESTS');
    const accepts = () =>
      tree.root.findAll(
        n =>
          typeof n.type === 'string' && n.props.accessibilityLabel === 'Accept',
      ).length;
    expect(accepts()).toBe(2);
    press(tree, 'Accept');
    await settle();
    expect(accepts()).toBe(1);

    act(() => openMenu('notifications'));
    await settle();
    press(tree, 'READ ALL');
    await settle();
    const readAll = tree.root.findAll(
      n => n.props.accessibilityLabel === 'READ ALL' && n.props.onPress,
    )[0];
    expect(readAll.props.accessibilityState.disabled).toBe(true);
  });

  it.each(['cancel', 'android back'])(
    'opens the bug report from the kebab and restores landscape and the panel on %s',
    async exit => {
      let back: (() => boolean) | undefined;
      jest.spyOn(BackHandler, 'addEventListener').mockImplementation(((
        _event: string,
        handler: () => boolean,
      ) => {
        back = handler;
        return { remove: () => (back = undefined) };
      }) as never);
      const tree = mount(
        <ApiProvider api={createDiscoverMockApi()}>
          <NavProvider>
            <MenuDrawer navigate={jest.fn()} />
          </NavProvider>
        </ApiProvider>,
      );
      act(() => openMenu('discover'));
      await settle();
      press(tree, 'More options');
      press(tree, 'Report bug');
      await settle();
      expect(json(tree)).toContain('Bug Report');
      expect(json(tree)).not.toContain('More options');
      expect(setOrientation).toHaveBeenLastCalledWith('portrait');
      if (exit === 'cancel') {
        press(tree, 'CANCEL');
      } else {
        act(() => {
          back?.();
        });
      }
      await settle();
      expect(json(tree)).not.toContain('Bug Report');
      expect(json(tree)).toContain('More options');
      expect(setOrientation).toHaveBeenLastCalledWith('landscape');
    },
  );

  it('submits the bug report opened from the kebab', async () => {
    const submitBugReport = jest.fn(() => Promise.resolve());
    setMenuApi({ ...createMockApi(), submitBugReport });
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    act(() => openMenu('discover'));
    await settle();
    press(tree, 'More options');
    press(tree, 'Report bug');
    await settle();
    act(() => tree.root.findByType(Dropdown).props.onChange('profile'));
    act(() =>
      tree.root.findByType(TextInput).props.onChangeText('It is stuck'),
    );
    press(tree, 'SUBMIT');
    await settle();
    expect(submitBugReport).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'profile',
        description: 'It is stuck',
      }),
    );
    expect(json(tree)).toContain('Bug Report Submitted!');
    // The form still covers the world: leaving it open would hide the next test's drawer.
    act(() => tree.unmount());
  });

  it('files the bug report and thanks the player over the world', async () => {
    const submitBugReport = jest.fn().mockResolvedValue(undefined);
    setMenuApi({
      ...createMockApi(),
      captureScreenshot: () => Promise.resolve('file:///shot.jpg'),
      submitBugReport,
    });
    const tree = mount(
      <ApiProvider api={createDiscoverMockApi()}>
        <NavProvider>
          <MenuDrawer navigate={jest.fn()} />
        </NavProvider>
      </ApiProvider>,
    );
    act(() => openMenu('discover'));
    await settle();
    press(tree, 'More options');
    press(tree, 'Report bug');
    await settle();
    press(tree, 'Issue Type');
    press(tree, t('BUG_REPORT_CATEGORY_CHAT'));
    const field = tree.root.findAll(
      (n: ReactTestInstance) =>
        n.props.accessibilityLabel === 'Description' && !!n.props.onChangeText,
    )[0];
    act(() => field.props.onChangeText('Messages arrive twice'));
    press(tree, 'SUBMIT');
    await settle();
    expect(submitBugReport).toHaveBeenCalledWith({
      category: 'chat',
      description: 'Messages arrive twice',
      screenshots: ['file:///shot.jpg'],
    });
    expect(json(tree)).toContain('Bug Report Submitted!');
    // The thanks stand alone over the brand background: Discover is not behind them.
    expect(json(tree)).not.toContain(t('DISCOVER_POPULAR'));
    press(tree, t('MENU_CLOSE'));
    expect(json(tree)).not.toContain('Bug Report Submitted!');
    setMenuApi(null);
  });

  it('keeps the form and its text when the report fails', async () => {
    setMenuApi({
      ...createMockApi(),
      submitBugReport: () => Promise.reject(new Error('offline')),
    });
    const tree = mount(
      <ApiProvider api={createDiscoverMockApi()}>
        <NavProvider>
          <MenuDrawer navigate={jest.fn()} />
        </NavProvider>
      </ApiProvider>,
    );
    act(() => openMenu('discover'));
    await settle();
    press(tree, 'More options');
    press(tree, 'Report bug');
    await settle();
    press(tree, 'Issue Type');
    press(tree, t('BUG_REPORT_CATEGORY_CHAT'));
    const field = tree.root.findAll(
      (n: ReactTestInstance) =>
        n.props.accessibilityLabel === 'Description' && !!n.props.onChangeText,
    )[0];
    act(() => field.props.onChangeText('Messages arrive twice'));
    press(tree, 'SUBMIT');
    await settle();
    expect(json(tree)).toContain(t('MENU_BUG_FAILED'));
    expect(json(tree)).toContain('Messages arrive twice');
    act(() => field.props.onChangeText('Messages arrive twice, always'));
    expect(json(tree)).not.toContain(t('MENU_BUG_FAILED'));
    act(() => tree.unmount());
    setMenuApi(null);
  });

  it('asks before reloading from the kebab and reloads the place on RELOAD', async () => {
    const control = jest.fn();
    const trackClick = jest.fn();
    setCoreForTests({ ...createMockCore(), enterWorld, control, trackClick });
    const show = jest.fn<void, [ModalSpec]>();
    registerModalApi({
      show,
      dismiss: jest.fn(),
      askPassword: jest.fn(),
      isOpen: () => false,
    });
    const tree = mount(<MenuDrawer navigate={jest.fn()} />);
    act(() => openMenu('discover'));
    await settle();
    press(tree, 'More options');
    press(tree, 'Reload');
    expect(json(tree)).not.toContain('Genesis Plaza PlazaPlaza');
    const spec = show.mock.calls[0][0];
    expect(spec.title).toBe('Stuck somewhere?');
    expect(spec.buttons.map(button => button.label)).toEqual([
      'CANCEL',
      'RELOAD',
    ]);
    expect(control).not.toHaveBeenCalled();
    act(() => spec.buttons[1].onPress?.());
    expect(control.mock.calls[0][0].tag).toBe(Control_Tags.ReloadScene);
    expect(trackClick).toHaveBeenCalledWith('reload', 'DISCOVER_IN_GAME', [
      { key: 'details', value: new PropertyValue.Text({ value: 'reload' }) },
    ]);
    registerModalApi(null);
  });

  describe('Exit', () => {
    const trackClick = jest.fn();
    const trackScreen = jest.fn();
    const exitWorld = jest.fn();
    const text = (key: string, value: string) => ({
      key,
      value: new PropertyValue.Text({ value }),
    });
    let nav!: ReturnType<typeof useNav>;
    const Probe = () => {
      nav = useNav();
      return null;
    };
    async function openExit(
      section: 'discover' | 'social' = 'discover',
      from: 'navbar' | 'explore_more' = 'navbar',
    ) {
      const tree = mount(
        <NavProvider>
          <Probe />
          <MenuDrawer navigate={jest.fn()} />
        </NavProvider>,
      );
      act(() =>
        nav.reset({ name: 'world', params: { place: mockFeatured[0] } }),
      );
      act(() => nav.setTab('settings'));
      act(() => openMenu(section));
      await settle();
      press(tree, from === 'navbar' ? 'Exit' : 'Explore more');
      await settle();
      return tree;
    }
    const dialog = (tree: ReturnType<typeof create>) =>
      tree.root.findByType(Dialog);

    beforeEach(() => {
      trackClick.mockClear();
      trackScreen.mockClear();
      exitWorld.mockClear();
      setCoreForTests({
        ...createMockCore(),
        trackClick,
        trackScreen,
        exitWorld,
      });
    });

    it('asks "Leave {scene}?" with the name of the Discover card', async () => {
      const tree = await openExit();
      expect(dialog(tree).props.title).toBe('Leave Genesis Plaza PlazaPlaza?');
      expect(dialog(tree).props.body).toBe('You’ll return to Discover.');
      expect(dialog(tree).props.buttons.map((b: any) => b.label)).toEqual([
        'STAY',
        'LEAVE',
      ]);
      expect(trackClick).toHaveBeenCalledWith('exit', 'DISCOVER_IN_GAME', []);
      expect(trackScreen).toHaveBeenCalledWith('EXIT_MODAL', [
        text('opened_from', 'navbar'),
      ]);
    });

    it('Explore more opens the same modal, reported as explore_more', async () => {
      const tree = await openExit('discover', 'explore_more');
      expect(dialog(tree).props.title).toBe('Leave Genesis Plaza PlazaPlaza?');
      expect(trackScreen).toHaveBeenCalledWith('EXIT_MODAL', [
        text('opened_from', 'explore_more'),
      ]);
      expect(trackClick).toHaveBeenCalledWith(
        'explore_more',
        'DISCOVER_IN_GAME',
        [],
      );
      expect(trackClick).not.toHaveBeenCalledWith(
        'exit',
        expect.anything(),
        [],
      );
    });

    it('STAY from Explore more returns to the open Discover section', async () => {
      const tree = await openExit('discover', 'explore_more');
      act(() => dialog(tree).props.buttons[0].onPress());
      expect(tree.root.findAllByType(Dialog)).toHaveLength(0);
      expect(json(tree)).toContain('Featured');
      expect(json(tree)).toContain('Explore more');
      expect(exitWorld).not.toHaveBeenCalled();
    });

    it('LEAVE from Explore more leaves like the navbar path', async () => {
      const tree = await openExit('discover', 'explore_more');
      act(() => dialog(tree).props.buttons[1].onPress());
      expect(exitWorld).toHaveBeenCalledTimes(1);
      expect(nav.route.name).toBe('home');
      expect(nav.state.tab).toBe('explore');
    });

    it('reports the section that was open when Exit was tapped', async () => {
      await openExit('social');
      expect(trackClick).toHaveBeenCalledWith('exit', 'SOCIAL_IN_GAME', []);
    });

    it('STAY closes the modal and keeps the section and the world', async () => {
      const tree = await openExit('social');
      act(() => dialog(tree).props.buttons[0].onPress());
      expect(tree.root.findAllByType(Dialog)).toHaveLength(0);
      expect(json(tree)).toContain('FRIENDS');
      expect(exitWorld).not.toHaveBeenCalled();
      expect(nav.route.name).toBe('world');
      expect(trackClick).toHaveBeenCalledWith('stay', 'EXIT_MODAL', []);
    });

    it('Android back and a tap outside also stay', async () => {
      const tree = await openExit();
      act(() => dialog(tree).props.onRequestClose());
      expect(tree.root.findAllByType(Dialog)).toHaveLength(0);
      expect(exitWorld).not.toHaveBeenCalled();
      expect(nav.route.name).toBe('world');
    });

    it('LEAVE exits the world and lands on the Discover tab, menu closed', async () => {
      const tree = await openExit();
      act(() => dialog(tree).props.buttons[1].onPress());
      expect(exitWorld).toHaveBeenCalledTimes(1);
      expect(nav.route.name).toBe('home');
      expect(nav.state.tab).toBe('explore');
      expect(trackClick).toHaveBeenCalledWith('leave', 'EXIT_MODAL', []);
      expect(tree.root.findAllByType(Dialog)).toHaveLength(0);
      expect(json(tree)).not.toContain('Featured');
    });
  });
});

describe('SocialPanel', () => {
  const actions = {
    jump: jest.fn(),
    accept: jest.fn(),
    decline: jest.fn(),
    cancel: jest.fn(),
    add: jest.fn(),
    unblock: jest.fn(),
    retry: jest.fn(),
  };
  const expanded = (tree: ReturnType<typeof create>, label: string) =>
    tree.root.findAll(
      n =>
        typeof n.type === 'string' &&
        n.props.accessibilityLabel === label &&
        n.props.accessibilityState,
    )[0].props.accessibilityState.expanded;

  it('starts empty sections collapsed and opens them on tap', () => {
    const online = mockFriends.filter(f => f.status === 'online');
    const tree = mount(
      <SocialPanel
        state={{ status: 'ready', ...mockSocial, friends: online }}
        actions={actions}
      />,
    );
    expect(expanded(tree, 'Online')).toBe(true);
    expect(expanded(tree, 'Offline')).toBe(false);
    press(tree, 'Offline');
    expect(expanded(tree, 'Offline')).toBe(true);
    press(tree, 'Online');
    expect(expanded(tree, 'Online')).toBe(false);
  });

  it('opens on NEARBY for a player with no friends yet', () => {
    const tree = mount(
      <SocialPanel
        state={{ status: 'ready', ...mockSocial, friends: [] }}
        actions={actions}
      />,
    );
    expect(json(tree)).toContain('ADD FRIEND');
    press(tree, 'FRIENDS');
    expect(json(tree)).toContain('No friends yet');
  });

  it('opens the profile from a nearby row and leaves the other rows alone', () => {
    const onProfile = jest.fn();
    const tree = mount(
      <SocialPanel
        state={{ status: 'ready', ...mockSocial }}
        actions={actions}
        onProfile={onProfile}
      />,
    );
    const rows = () => tree.root.findAllByType(FriendRow);
    press(tree, 'NEARBY');
    const [first] = mockSocial.nearby;
    const row = rows().find(r => r.props.name === first.name)!;
    act(() =>
      row
        .findAll(n => typeof n.props.onPress === 'function')[0]
        .props.onPress(),
    );
    expect(onProfile).toHaveBeenCalledWith(first.address);
    press(tree, t('MENU_SOCIAL_ADD_FRIEND'));
    expect(actions.add).toHaveBeenCalledWith(first.address);
    expect(onProfile).toHaveBeenCalledTimes(1);
  });

  it('opens the profile from friend and request rows, and the action button does not', () => {
    const onProfile = jest.fn();
    const named = <T extends { address: string }>(list: T[]) =>
      list.map(p => ({ ...p, name: `P${p.address.slice(-2)}` }));
    const friends = named(mockSocial.friends);
    const requests = named(mockSocial.requests);
    const tree = mount(
      <SocialPanel
        state={{ status: 'ready', friends, requests, nearby: [] }}
        actions={actions}
        onProfile={onProfile}
        initialTab="friends"
      />,
    );
    const tapByName = (name: string) => {
      const row = tree.root
        .findAllByType(FriendRow)
        .find(r => r.props.name === name)!;
      const player = row.findAll(
        n =>
          n.props.accessibilityRole === 'button' &&
          n.props.accessibilityLabel === name,
      )[0];
      act(() => player.props.onPress());
    };
    const addresses = (list: { address: string; name: string }[]) =>
      list.map(p => [p.name, p.address] as const);
    const friendRows = addresses(friends);
    for (const [name, address] of friendRows) {
      onProfile.mockClear();
      tapByName(name);
      expect(onProfile).toHaveBeenCalledWith(address);
    }
    press(tree, 'REQUESTS');
    for (const [name, address] of addresses(requests)) {
      onProfile.mockClear();
      tapByName(name);
      expect(onProfile).toHaveBeenCalledWith(address);
    }
    onProfile.mockClear();
    press(tree, t('MENU_ACCEPT'));
    press(tree, t('MENU_CANCEL_REQUEST'));
    expect(onProfile).not.toHaveBeenCalled();
    press(tree, 'FRIENDS');
    press(tree, t('MENU_SOCIAL_UNBLOCK'));
    expect(onProfile).not.toHaveBeenCalled();
    Object.values(actions).forEach(fn => fn.mockClear());
  });

  it('never says "Same place": the line under a name is the scene or world the player is in', () => {
    const tree = mount(
      <SocialPanel
        state={{ status: 'ready', ...mockSocial }}
        actions={actions}
      />,
    );
    const [elsewhere, here] = tree.root
      .findAllByType(FriendRow)
      .filter(r => r.props.action?.kind === 'jumpIn');
    expect(elsewhere.props.place).toBe('Place Name');
    expect(here.props.place).toBe('Genesis Plaza');
    expect(here.props.action.disabled).toBe(true);
    expect(json(tree)).not.toMatch(/same place/i);
    press(tree, 'NEARBY');
    expect(json(tree)).not.toMatch(/same place/i);
  });

  it('lists every nearby player: friends without a button, others to add, sent ones pending', () => {
    const [friend] = mockFriends;
    const sent = mockRequests.find(r => r.direction === 'sent')!;
    const received = mockRequests[0];
    const [stranger] = mockNearby;
    const tree = mount(
      <SocialPanel
        state={{
          status: 'ready',
          ...mockSocial,
          nearby: [friend, sent, received, stranger],
        }}
        actions={actions}
        initialTab="nearby"
      />,
    );
    const rows = tree.root.findAllByType(FriendRow);
    expect(rows.map(r => r.props.action?.kind)).toEqual([
      undefined,
      'pending',
      'request',
      'addFriend',
    ]);
    expect(rows.map(r => r.props.place)).toEqual(
      [friend, sent, received, stranger].map(p => p.place),
    );
    act(() => rows[1].props.action.onPress());
    expect(actions.cancel).not.toHaveBeenCalled();
    act(() => rows[3].props.action.onPress());
    expect(actions.add).toHaveBeenCalledWith(stranger.address);
    act(() => rows[2].props.action.onAccept());
    expect(actions.accept).toHaveBeenCalledWith(received.address);
  });

  it('keeps the row after Add Friend and flips its button to Pending', async () => {
    const api = createMockApi();
    const person = mockNearby[0];
    const Harness = () => {
      const [state, dispatch] = useReducer(socialReducer, {
        status: 'ready',
        ...mockSocial,
      } as SocialState);
      return (
        <SocialPanel
          state={state}
          initialTab="nearby"
          actions={{
            ...actions,
            add: address => {
              dispatch({ type: 'requested', address });
              api.sendRequest(address);
            },
          }}
        />
      );
    };
    const tree = mount(<Harness />);
    const action = () =>
      tree.root
        .findAllByType(FriendRow)
        .find(r => r.props.name === person.name && r.props.action)!.props.action
        .kind;
    expect(tree.root.findAllByType(FriendRow)).toHaveLength(10);
    expect(action()).toBe('addFriend');
    act(() => tree.root.findAllByType(FriendRow)[0].props.action.onPress());
    expect(tree.root.findAllByType(FriendRow)).toHaveLength(10);
    expect(tree.root.findAllByType(FriendRow)[0].props.action.kind).toBe(
      'pending',
    );
    expect(json(tree)).toContain('NEARBY');
    expect(json(tree)).toContain('10');
  });

  it('scrolls back to the top when the tab changes', () => {
    const tree = mount(
      <SocialPanel
        state={{ status: 'ready', ...mockSocial }}
        actions={actions}
      />,
    );
    const scrollTo = jest.fn();
    const list = tree.root.findByType(ScrollView);
    (list.instance as unknown as { scrollTo: typeof scrollTo }).scrollTo =
      scrollTo;
    scrollTo.mockClear();
    press(tree, 'NEARBY');
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });
    press(tree, 'REQUESTS');
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

  it('keeps the tab when a reload brings the first friend', () => {
    const panel = (friends: typeof mockFriends) => (
      <SocialPanel
        state={{ status: 'ready', ...mockSocial, friends }}
        actions={actions}
      />
    );
    const tree = mount(panel([]));
    act(() => tree.update(wrap(panel(mockFriends))));
    expect(json(tree)).toContain('ADD FRIEND');
  });
});

describe('world drawer slot', () => {
  it('registers itself and pushes the fullscreen pages on the route stack', async () => {
    const Slot = getScreen('worldDrawer')!;
    expect(Slot).toBeDefined();
    let nav: ReturnType<typeof useNav> | undefined;
    const Probe = () => {
      nav = useNav();
      return null;
    };
    resetDrawerForTests();
    setMenuApi(createMockApi());
    const tree = mount(
      <NavProvider>
        <Probe />
        <Slot params={undefined as never} />
      </NavProvider>,
    );
    act(() => openMenu('discover'));
    await settle();
    press(tree, 'Settings');
    expect(nav?.route.name).toBe('settings');
  });
});

describe('share', () => {
  it('opens the OS share sheet with the scene message', async () => {
    const spy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.dismissedAction });
    await shareScene({
      title: 'Plaza',
      creator: '',
      link: 'https://decentraland.org/jump/places?position=0,0',
    });
    expect(spy.mock.calls[0][0].message).toContain('Join Me At Plaza');
    expect(spy.mock.calls[0][0].message).toContain(
      'https://decentraland.org/jump/places?position=0,0',
    );
    spy.mockRejectedValueOnce(new Error('cancelled'));
    await expect(
      shareScene({
        title: 'Plaza',
        creator: '',
        link: 'https://decentraland.org/jump/places?position=0,0',
      }),
    ).resolves.toBeUndefined();
  });
});

describe('profile opened from the world', () => {
  let nav!: ReturnType<typeof useNav>;
  function Harness() {
    nav = useNav();
    useAppWiring(() => {});
    return <Shell locale="en" onJumpIn={() => {}} onLeave={() => {}} />;
  }
  const tapPlayer = (tree: ReturnType<typeof create>, name: string) => {
    const player = tree.root.findAll(
      n =>
        n.props.accessibilityRole === 'button' &&
        n.props.accessibilityLabel === name,
    )[0];
    act(() => player.props.onPress());
  };

  beforeEach(() => {
    resetDrawerForTests();
    setMenuApi(createMockApi());
    setCoreForTests({ ...createMockCore(), enterWorld });
    registerScreen('profile', () => <Text>PROFILE_ROUTE</Text>);
  });
  afterAll(() => {
    setMenuApi(null);
    setCoreForTests(undefined);
  });

  async function inWorld() {
    const tree = mount(
      <NavProvider>
        <Harness />
      </NavProvider>,
    );
    act(() => nav.reset({ name: 'world', params: { place: {} as never } }));
    return tree;
  }

  it.each([
    ['FRIENDS', mockSocial.friends[0].name],
    ['REQUESTS', mockSocial.requests[0].name],
    ['NEARBY', mockSocial.nearby[0].name],
  ])(
    'returns to the %s tab of Social when the profile closes',
    async (tab, name) => {
      const tree = await inWorld();
      act(() => openMenu('social'));
      await settle();
      press(tree, tab);
      tapPlayer(tree, name);
      expect(nav.route.name).toBe('profile');
      expect(json(tree)).toContain('PROFILE_ROUTE');
      act(() => nav.pop());
      await settle();
      expect(nav.route.name).toBe('world');
      expect(json(tree)).not.toContain('PROFILE_ROUTE');
      expect(json(tree)).toContain(name);
      act(() => closeMenu());
    },
  );

  it('lets the drawer close once the profile is closed', async () => {
    const tree = await inWorld();
    act(() => openMenu('social'));
    await settle();
    press(tree, 'REQUESTS');
    tapPlayer(tree, mockSocial.requests[0].name);
    act(() => nav.pop());
    press(tree, t('MENU_CLOSE'));
    expect(json(tree)).not.toContain('REQUESTS');
  });

  it('still returns to the bare world from a profile the chat or an avatar opened', async () => {
    const tree = await inWorld();
    act(() => emitIntent({ type: 'open_profile', address: '0xabc' }));
    expect(nav.route.name).toBe('profile');
    act(() => nav.pop());
    expect(nav.route.name).toBe('world');
    expect(json(tree)).not.toContain('PROFILE_ROUTE');
    expect(json(tree)).not.toContain('REQUESTS');
  });
});
