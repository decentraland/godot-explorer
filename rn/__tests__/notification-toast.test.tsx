import { ReactElement } from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NotificationRow } from '@dcl/ui-native';
import { Hud } from '../src/hud/Hud';
import { coreHudApi, HudApi } from '../src/hud/hudApi';
import { HudIntent, onIntent, setMenuOpen } from '../src/hud/hudSignals';
import {
  dropToast,
  EMPTY_TOASTS,
  ingestToasts,
  TOAST_MAX_AGE_MS,
} from '../src/hud/notificationToasts';
import { NotificationToast } from '../src/hud/NotificationToast';
import { useNotificationToasts } from '../src/hud/useNotificationToasts';
import type { MenuNotification, NotificationsResult } from '../src/menu/types';

const NOW = 1_700_000_000_000;
const note = (
  id: string,
  ageMs: number,
  read = false,
): MenuNotification => ({
  id,
  type: 'friendship_accepted',
  read,
  timestamp: NOW - ageMs,
  subject: 'Ana',
  image: '',
});

const metrics = {
  frame: { x: 0, y: 0, width: 800, height: 360 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const mounted: ReactTestRenderer[] = [];
function mount(node: ReactElement): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>,
    );
  });
  mounted.push(tree);
  return tree;
}
const text = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON());
const settle = (ms = 20) =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, ms));
  });

afterEach(() => {
  act(() => mounted.splice(0).forEach(tree => tree.unmount()));
  setMenuOpen(false);
});

describe('toast queue', () => {
  it('queues each unread notification under five minutes old once, oldest first', () => {
    const items = [
      note('new', 1000),
      note('older', 2000),
      note('stale', TOAST_MAX_AGE_MS + 1),
      note('read', 1000, true),
    ];
    const first = ingestToasts(EMPTY_TOASTS, items, NOW);
    expect(first.queue.map(n => n.id)).toEqual(['older', 'new']);
    const again = ingestToasts(first, items, NOW + 60_000);
    expect(again).toBe(first);
    expect(dropToast(again, 'older').queue.map(n => n.id)).toEqual(['new']);
  });

  it('drops a queued notification read meanwhile', () => {
    const queued = ingestToasts(EMPTY_TOASTS, [note('a', 1000)], NOW);
    const read = ingestToasts(queued, [note('a', 1000, true)], NOW);
    expect(read.queue).toEqual([]);
  });
});

describe('useNotificationToasts', () => {
  function Probe({
    load,
    seen,
  }: {
    load: () => Promise<NotificationsResult>;
    seen: (string | null)[];
  }) {
    const { current } = useNotificationToasts(load, 10, () => NOW);
    seen.push(current?.id ?? null);
    return null;
  }

  it('polls until a notification arrives, and stops for a guest', async () => {
    const answers: NotificationsResult[] = [
      { status: 'error' },
      { status: 'ok', items: [note('a', 1000)] },
    ];
    const load = jest.fn(async () =>
      answers.length > 1 ? answers.shift()! : answers[0],
    );
    const seen: (string | null)[] = [];
    mount(<Probe load={load} seen={seen} />);
    await settle(60);
    expect(seen).toContain('a');

    const guest = jest.fn(
      async (): Promise<NotificationsResult> => ({ status: 'guest' }),
    );
    mount(<Probe load={guest} seen={[]} />);
    await settle(60);
    expect(guest).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationToast', () => {
  const props = {
    item: note('a', 1000),
    top: 16,
    now: NOW,
    animate: false,
  };

  it('is the in-game Notifications card; a tap opens it and takes it away', async () => {
    const onOpen = jest.fn();
    const onDone = jest.fn();
    const tree = mount(
      <NotificationToast
        {...props}
        showMs={Infinity}
        onOpen={onOpen}
        onDismiss={jest.fn()}
        onDone={onDone}
      />,
    );
    const row = tree.root.findByType(NotificationRow);
    expect(row.props.inGame).toBe(true);
    act(() => row.props.onPress());
    await settle();
    expect(onOpen).toHaveBeenCalledWith(props.item);
    expect(onDone).toHaveBeenCalledWith('a');
  });

  it('leaves by itself after its time on screen', async () => {
    const onDone = jest.fn();
    mount(
      <NotificationToast
        {...props}
        showMs={30}
        onOpen={jest.fn()}
        onDismiss={jest.fn()}
        onDone={onDone}
      />,
    );
    await settle(10);
    expect(onDone).not.toHaveBeenCalled();
    await settle(60);
    expect(onDone).toHaveBeenCalledWith('a');
  });
});

describe('Hud toast', () => {
  const api = (items: MenuNotification[]): HudApi => ({
    ...coreHudApi,
    subscribe: () => () => {},
    send: () => {},
    ownProfile: async () => ({
      address: '0x1',
      name: 'Me',
      tag: '',
      claimed: true,
      color: '#fff',
      own: true,
    }),
    notifications: async () => ({
      status: 'ok',
      items: items.map(n => ({ ...n, timestamp: Date.now() - 1000 })),
    }),
  });

  it('shows a new notification on top and opens it through the menu on tap', async () => {
    const intents: HudIntent[] = [];
    const off = onIntent(intent => intents.push(intent));
    const tree = mount(
      <Hud
        api={api([note('a', 0)])}
        welcome={false}
        animate={false}
        toastMs={Infinity}
      />,
    );
    await settle();
    const row = tree.root.findByType(NotificationRow);
    expect(text(tree)).toContain('Ana');
    act(() => row.props.onPress());
    expect(intents).toEqual([
      expect.objectContaining({
        type: 'open_notification',
        notification: expect.objectContaining({ id: 'a' }),
      }),
    ]);
    off();
  });

  it('holds the toast under the loading cover', async () => {
    const tree = mount(
      <Hud
        api={api([note('a', 0)])}
        welcome={false}
        animate={false}
        toastMs={Infinity}
        covered
      />,
    );
    await settle();
    expect(tree.root.findAllByType(NotificationRow)).toHaveLength(0);
  });
});
