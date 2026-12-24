import { Linking } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Dialog, Menu, ToastProvider } from '@dcl/ui-native';
import { SocialPanel } from '../src/menu/SocialPanel';
import { PlayerWindow } from '../src/profile/PlayerWindow';
import { MOCK_PROFILE } from '../src/profile/mockData';
import { useChatFeed } from '../src/hud/useChatFeed';
import type { HudApi } from '../src/hud/hudApi';
import type { HudEvent } from '../src/hud/types';
import type { Relationship } from '../src/social/api';

const SELF = `0x${'a'.repeat(40)}`;
const OTHER = `0x${'b'.repeat(40)}`;
const NEXT = `0x${'c'.repeat(40)}`;
let mockOwner = SELF;
const mockListeners = new Set<(change: string) => void>();
jest.mock('../src/social', () => ({
  socialSession: () => mockSession,
  subscribeSocial: (fn: (change: string) => void) => {
    mockListeners.add(fn);
    return () => mockListeners.delete(fn);
  },
}));
jest.mock('../src/core', () => ({
  core: () => ({
    address: () => mockOwner,
    urls: () => ({ host: 'https://test.invalid' }),
  }),
}));

function fixture() {
  let relationship: Relationship = 'none';
  let muted = false;
  const changed = new Set<() => void>();
  const update = (next: Relationship) => {
    relationship = next;
    changed.forEach(f => f());
  };
  return {
    relationship: jest.fn(
      async (_target: string): Promise<Relationship> => relationship,
    ),
    subscribePlayer: (_target: string, fn: () => void) => {
      changed.add(fn);
      return () => changed.delete(fn);
    },
    mutual: async () => null,
    loadMutes: jest.fn(async () => {}),
    isMuted: () => muted,
    hidesChat: (address: string) => muted && address === OTHER,
    setMuted: jest.fn(async (_address: string, value: boolean) => {
      muted = value;
      update(relationship);
      mockListeners.forEach(f => f('friends'));
    }),
    sendRequest: jest.fn(async () => update('sent')),
    cancel: jest.fn(async () => update('none')),
    accept: jest.fn(async () => update('friends')),
    unfriend: jest.fn(async () => update('none')),
    block: jest.fn(async () => update('blocked')),
    unblock: jest.fn(async () => update('none')),
    update,
  };
}
let mockSession: ReturnType<typeof fixture>;
let tree: ReactTestRenderer;
const render = (address: string) => (
  <ToastProvider>
    <PlayerWindow
      profile={{ ...MOCK_PROFILE, name: 'Target', address }}
      avatarVisible={false}
      avatarProfile={address}
      onCopyAddress={jest.fn()}
      onClose={jest.fn()}
    />
  </ToastProvider>
);
const mount = async (address = OTHER) => {
  await act(async () => {
    tree = create(render(address));
  });
};
const button = (label: string) =>
  tree.root
    .findAllByProps({ accessibilityLabel: label })
    .find(n => n.props.onPress)?.props.onPress;
const press = async (label: string) => {
  await act(async () => {
    button(label)();
  });
};
const choose = async (key: string) => {
  await press('Profile actions');
  const menu = tree.root.findByType(Menu);
  expect(menu.props.items.map((i: { key: string }) => i.key)).toContain(key);
  await act(async () => {
    menu.props.onSelect(key);
  });
};
const confirm = async () => {
  const dialog = tree.root.findByType(Dialog);
  expect(dialog.props.title).toContain('Target');
  await act(async () => {
    dialog.props.buttons[1].onPress();
  });
};
beforeEach(() => {
  mockOwner = SELF;
  mockSession = fixture();
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});
afterEach(() => {
  act(() => tree?.unmount());
  jest.restoreAllMocks();
});

it.each(['friends', 'requests', 'nearby'] as const)(
  'opens %s rows without invoking their side actions',
  async tab => {
    const select = jest.fn();
    const side = jest.fn();
    const person = {
      address: OTHER,
      name: 'Other',
      avatar: '',
      color: 'white',
      claimed: false,
    };
    await act(async () => {
      tree = create(
        <SocialPanel
          initialTab={tab}
          onProfile={select}
          actions={{
            jump: side,
            accept: side,
            decline: side,
            cancel: side,
            add: side,
            unblock: side,
            retry: side,
          }}
          state={{
            status: 'ready',
            friends: [
              { ...person, status: 'online', place: 'Genesis Plaza' },
              { ...person, address: NEXT, name: 'Offline', status: 'offline' },
            ],
            requests: [{ ...person, direction: 'received' }],
            nearby: [person],
          }}
        />,
      );
    });
    await press(tab === 'friends' ? 'Other, Genesis Plaza' : 'Other');
    expect(select).toHaveBeenCalledWith(OTHER);
    if (tab === 'friends') {
      await press('Offline');
      expect(select).toHaveBeenLastCalledWith(NEXT);
    }
    expect(side).not.toHaveBeenCalled();
  },
);

it('targets the selected address once, cancels outgoing and accepts incoming changes', async () => {
  await mount();
  const add = button('ADD FRIEND');
  await act(async () => {
    add();
    add();
  });
  expect(mockSession.sendRequest).toHaveBeenCalledTimes(1);
  expect(mockSession.sendRequest).toHaveBeenCalledWith(OTHER);
  await choose('cancel');
  expect(mockSession.cancel).toHaveBeenCalledWith(OTHER);
  await act(async () => mockSession.update('received'));
  await press('Accept');
  expect(mockSession.accept).toHaveBeenCalledWith(OTHER);
  expect(button('EDIT PROFILE')).toBeUndefined();
  await choose('unfriend');
  expect(mockSession.unfriend).not.toHaveBeenCalled();
  await confirm();
  expect(mockSession.unfriend).toHaveBeenCalledWith(OTHER);
  expect(button('ADD FRIEND')).toBeDefined();
});

it('confirms block and opens the official form only after explicit confirmation', async () => {
  await mount();
  await choose('block');
  expect(mockSession.block).not.toHaveBeenCalled();
  await confirm();
  expect(mockSession.block).toHaveBeenCalledWith(OTHER);
  expect(button('ADD FRIEND')).toBeUndefined();
  await choose('unblock');
  expect(mockSession.unblock).toHaveBeenCalledWith(OTHER);
  await choose('report');
  act(() => tree.root.findByType(Dialog).props.onRequestClose());
  expect(Linking.openURL).not.toHaveBeenCalled();
  await choose('report');
  await confirm();
  expect(Linking.openURL).toHaveBeenCalledWith(
    `https://test.invalid/report/players?player_address=${SELF}&reported_address=${OTHER}`,
  );
});

it('retries unknown status and drops late results and old-account taps', async () => {
  let finish!: (status: Relationship) => void;
  mockSession.relationship
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error('offline'));
  await mount();
  await act(async () => tree.update(render(NEXT)));
  await press('TRY AGAIN');
  await act(async () => finish('friends'));
  expect(mockSession.relationship).toHaveBeenLastCalledWith(NEXT);
  mockOwner = NEXT;
  await press('ADD FRIEND');
  expect(mockSession.sendRequest).not.toHaveBeenCalled();
});

it('keeps the actions visible while a stream update is loading', async () => {
  await mount();
  let finish!: (value: Relationship) => void;
  mockSession.relationship.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  await act(async () => mockSession.update('received'));
  expect(button('ADD FRIEND')).toBeDefined();
  expect(button('Profile actions')).toBeDefined();
  await act(async () => finish('received'));
  expect(button('Accept')).toBeDefined();
});

it('never offers actions on self or an invalid address', async () => {
  await mount(SELF);
  expect(button('Profile actions')).toBeUndefined();
  await act(async () => tree.update(render('invalid')));
  expect(mockSession.relationship).not.toHaveBeenCalled();
});

async function mountChat() {
  let emit!: (event: HudEvent) => void;
  let feed!: ReturnType<typeof useChatFeed>['feed'];
  const api = {
    subscribe: (fn: typeof emit) => {
      emit = fn;
      return () => {};
    },
    ownProfile: async () => ({ address: SELF }),
    resolveProfile: jest.fn(async (address: string) => ({ address })),
  } as unknown as HudApi;
  function Chat() {
    feed = useChatFeed(api, false, false).feed;
    return null;
  }
  await act(async () => {
    tree = create(
      <>
        {render(OTHER)}
        <Chat />
      </>,
    );
  });
  const message = (address: string) =>
    act(async () => {
      emit({ type: 'unread_chat', data: { count: 15 } });
      emit({ type: 'chat', data: { address, message: 'hi', timestamp: 1 } });
    });
  return { message, feed: () => feed };
}

it('chat never waits for or retries the mute endpoint, and filters history on recovery', async () => {
  mockSession.loadMutes.mockImplementation(() => new Promise<void>(() => {}));
  const { message, feed } = await mountChat();
  await message(OTHER);
  await message(NEXT);
  await message(OTHER);
  expect(mockSession.loadMutes).toHaveBeenCalledTimes(1);
  expect(feed().unread).toBe(3);
  await act(async () => mockSession.setMuted(OTHER, true));
  expect(feed().lines.map(line => line.address)).toEqual([NEXT]);
  expect(feed().unread).toBe(1);
});

it('mute removes history and unread, ignores raw engine totals, and allows future text after unmute', async () => {
  const { message, feed } = await mountChat();
  await message(OTHER);
  await choose('mute');
  await message(OTHER);
  expect(feed()).toEqual({ lines: [], unread: 0 });
  await message(NEXT);
  expect(feed().unread).toBe(1);
  await act(async () => tree.root.findByType(Menu).props.onSelect('unmute'));
  await message(OTHER);
  expect(feed().lines.map(line => line.address)).toEqual([NEXT, OTHER]);
  expect(feed().unread).toBe(2);
});
