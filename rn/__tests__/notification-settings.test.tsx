import {
  AppState,
  Dimensions,
  Linking,
  NativeModules,
  Platform,
} from 'react-native';
import { act, create } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Button, Notification, Switch } from '@dcl/ui-native';
import { setCoreForTests } from '../src/core';
import { resetCoreEventsForTests } from '../src/core/events';
import { createMockCore } from '../src/core/mock';
import { State } from '../src/core/native';
import { isReminded } from '../src/discover/catalog';
import { toggleEventReminder } from '../src/discover/reminders';
import { defaults } from '../src/notifications/settings';
import { usePushRegistration } from '../src/notifications/usePushRegistration';
import { NotificationsSection } from '../src/settings/NotificationsSection';
import { SettingsScreen } from '../src/settings/SettingsScreen';
import { createMockApi } from '../src/settings/mockApi';

const platform = Platform.OS;
const storage = new Map<string, string>();
const track = jest.fn();
const register = jest.fn();
const push = {
  hasPermission: jest.fn(async () => true),
  readPreferences: jest.fn(async (key: string) => storage.get(key) ?? null),
  savePreferences: jest.fn(async (key: string, json: string) => {
    storage.set(key, json);
  }),
  setActiveWallet: jest.fn(),
  getToken: jest.fn(async () => 'mock'),
  deviceInfo: jest.fn(async () => ({
    locale: 'en',
    timezone: 'UTC',
    appVersion: 'test',
  })),
  schedule: jest.fn(),
  cancel: jest.fn(),
};
let wallet: string | undefined;
let stateChanged: (state: State) => void;
let appState: (state: 'active' | 'background') => void;
let tree: ReturnType<typeof create>;

beforeEach(() => {
  jest.clearAllMocks();
  storage.clear();
  wallet = '0xAA';
  Platform.OS = 'android';
  NativeModules.DclPush = push;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    appState = listener;
    return { remove: jest.fn() };
  });
  setCoreForTests({
    ...createMockCore({ signedIn: true }),
    address: () => wallet,
    track,
    setPushRegistration: register,
    addListener: listener => {
      stateChanged = listener.stateChanged;
      return 1n;
    },
  });
});

afterEach(() => {
  act(() => tree?.unmount());
  setCoreForTests(undefined);
  resetCoreEventsForTests();
  jest.restoreAllMocks();
  delete NativeModules.DclPush;
  delete NativeModules.DclNotificationSettings;
  Platform.OS = platform;
});

async function mount(element = <NotificationsSection />) {
  await act(async () => {
    tree = create(element);
  });
}

const switches = () => tree.root.findAllByType(Switch).map(node => node.props);
const values = () => switches().map(s => s.value);
const disabled = () => switches().map(s => s.disabled);
const change = (index: number, value: boolean) =>
  act(async () => {
    await switches()[index].onChange(value);
  });
const all = [true, true, true, true];
const none = [false, false, false, false];

it('opens system settings, refreshes on return, masks revoked values and restores them', async () => {
  Platform.OS = 'ios';
  delete NativeModules.DclPush;
  NativeModules.DclNotificationSettings = push;
  const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  push.hasPermission.mockResolvedValueOnce(false);
  await mount();
  expect(disabled()).toEqual(all);
  expect(values()).toEqual(none);
  expect(switches().map(s => s.label)).toEqual([
    'All Notifications',
    'Places',
    'Events Reminder',
    'Social',
  ]);
  expect(switches().map(s => s.dimmed)).toEqual(none);
  expect(tree.root.findByType(Button).props.fullWidth).toBe(false);
  await change(0, true);
  tree.root.findByType(Notification).props.onAction();
  expect(open).toHaveBeenCalledTimes(1);
  await act(async () => appState('active'));
  expect(tree.root.findAllByType(Notification)).toHaveLength(0);
  expect(disabled()).toEqual(none);
  expect(values()).toEqual(all);
  expect(track).not.toHaveBeenCalled();
  expect(storage.size).toBe(0);
  await change(2, false);
  push.hasPermission.mockResolvedValueOnce(false);
  await act(async () => appState('active'));
  expect(disabled()).toEqual(all);
  expect(values()).toEqual(none);
  await act(async () => appState('active'));
  expect(values()).toEqual([true, true, false, true]);
  expect(track).toHaveBeenCalledTimes(1);
});

it('preserves mixed choices across master, remount and case-insensitive wallet changes', async () => {
  await mount();
  await change(1, false);
  await change(1, false);
  await change(0, false);
  await change(3, false);
  expect(disabled()).toEqual([false, true, true, true]);
  expect(switches().map(s => s.dimmed)).toEqual([false, true, true, true]);
  expect(values()).toEqual([false, false, true, true]);
  expect(track).toHaveBeenCalledTimes(2);
  expect(track).toHaveBeenNthCalledWith(1, 'NOTIFICATION_SETTING_CHANGED', [
    {
      key: 'category',
      value: expect.objectContaining({ inner: { value: 'top_events' } }),
    },
    {
      key: 'value',
      value: expect.objectContaining({ inner: { value: false } }),
    },
  ]);
  act(() => tree.unmount());
  await mount();
  expect(values()).toEqual([false, false, true, true]);
  await change(0, true);
  expect(values()).toEqual([true, false, true, true]);
  expect(disabled()).toEqual(none);
  wallet = undefined;
  await act(async () => stateChanged(new State.SignedOut()));
  expect(disabled()).toEqual(all);
  expect(values()).toEqual(none);
  wallet = '0xBB';
  await act(async () => stateChanged(new State.SignedIn()));
  expect(values()).toEqual(all);
  await change(3, false);
  await act(async () => appState('background'));
  wallet = '0xaa';
  await act(async () => appState('active'));
  expect(values()).toEqual([true, false, true, true]);
  expect(JSON.parse(storage.get('0xbb')!)).toEqual({
    ...defaults,
    social: false,
  });
  expect(track).toHaveBeenCalledTimes(4);
});

it('ignores stale reads, presses and save completions after a switch', async () => {
  let resolveRead!: (s: string) => void;
  push.readPreferences.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        resolveRead = resolve;
      }),
  );
  await mount();
  wallet = '0xBB';
  await act(async () => appState('active'));
  await act(async () =>
    resolveRead(JSON.stringify({ ...defaults, master: false })),
  );
  expect(values()).toEqual(all);
  let resolveWrite!: () => void;
  push.savePreferences.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        resolveWrite = resolve;
      }),
  );
  const oldPress = switches()[3].onChange;
  act(() => {
    oldPress(false);
  });
  wallet = '0xAA';
  await act(async () => stateChanged(new State.SignedIn()));
  await act(async () => resolveWrite());
  await act(async () => oldPress(false));
  expect(values()).toEqual(all);
  expect(push.savePreferences).toHaveBeenCalledTimes(1);
  expect(track).not.toHaveBeenCalled();
});

it('fails closed on bad storage, retries and keeps the previous values when a save fails', async () => {
  push.readPreferences.mockResolvedValueOnce('{}');
  await mount();
  expect(disabled()).toEqual(all);
  await act(async () => tree.root.findByType(Notification).props.onAction());
  push.savePreferences.mockRejectedValueOnce(new Error('disk full'));
  await change(0, false);
  expect(values()).toEqual(all);
  expect(track).not.toHaveBeenCalled();
  await change(0, false);
  expect(values()[0]).toBe(false);
});

it('drops a slow permission response after a newer OS verdict', async () => {
  let finish!: (allowed: boolean) => void;
  push.hasPermission.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  await mount();
  await act(async () => appState('active'));
  await act(async () => finish(false));
  expect(values()).toEqual(all);
  expect(disabled()).toEqual(none);
});

it('hides the route, including a selected detail, in split and narrow landscape', async () => {
  const size = (width: number, height: number) =>
    Dimensions.set({ window: { width, height, scale: 1, fontScale: 1 } });
  size(360, 800);
  await mount(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 360, height: 800 },
        insets: { top: 0, bottom: 0, left: 0, right: 0 },
      }}
    >
      <SettingsScreen api={createMockApi()} initialSection="notifications" />
    </SafeAreaProvider>,
  );
  expect(switches()).toHaveLength(4);
  for (const width of [800, 530]) {
    await act(async () => size(width, 360));
    expect(tree.root.findAllByType(NotificationsSection)).toHaveLength(0);
    expect(JSON.stringify(tree.toJSON())).not.toContain('Notifications');
  }
});

it('keeps OS registration distinct from preferences and ignores offline and late tokens', async () => {
  function Registration({ signedIn }: { signedIn: boolean }) {
    usePushRegistration(signedIn);
    return null;
  }
  storage.set('0xaa', JSON.stringify({ ...defaults, master: false }));
  push.getToken.mockRejectedValueOnce(new Error('offline'));
  await mount(<Registration signedIn />);
  expect(register).not.toHaveBeenCalled();
  await act(async () => appState('active'));
  expect(register).toHaveBeenCalledWith(
    expect.objectContaining({ permission: 'granted', token: 'mock' }),
  );
  let finish!: (token: string) => void;
  push.getToken.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  await act(async () => appState('active'));
  wallet = undefined;
  await act(async () => tree.update(<Registration signedIn={false} />));
  await act(async () => finish('stale'));
  expect(push.setActiveWallet).toHaveBeenLastCalledWith(null);
  expect(register).toHaveBeenCalledTimes(1);
  expect(track).not.toHaveBeenCalled();
});

it('applies late reminder changes only to the original wallet’s alarm', async () => {
  const event = { id: 'party', title: 'Party', startsAt: Date.now() + 600000 };
  const api = { setReminder: jest.fn(async () => {}) };
  api.setReminder.mockRejectedValueOnce(new Error('offline'));
  await expect(toggleEventReminder(api, event, true)).rejects.toThrow(
    'offline',
  );
  expect(push.schedule).not.toHaveBeenCalled();
  for (const on of [true, false]) {
    wallet = '0xAA';
    const pending = toggleEventReminder(api, event, on);
    wallet = '0xBB';
    await pending;
    expect(isReminded(event.id)).toBe(false);
  }
  expect(push.hasPermission).not.toHaveBeenCalled();
  expect(push.schedule.mock.calls.map(call => call[0])).toEqual([
    'event-0xaa:party',
  ]);
  expect(push.cancel.mock.calls).toEqual([['event-0xaa:party']]);
});
