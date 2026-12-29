import '../settings/gallery';
import { ReactElement, ReactNode } from 'react';
import { behindSheet } from '../discover/SheetShell';
import { registerAlias, registerPreview } from '../gallery/registry';
import { t } from '../i18n';
import { Backdrop } from './Backdrop';
import { BugReportModal } from './BugReportModal';
import { DiscoverPanel, DiscoverPanelProps } from './DiscoverPanel';
import { ExitSceneModal } from './ExitSceneModal';
import { MenuDrawerView } from './MenuDrawerView';
import {
  mockEvents,
  mockFeatured,
  mockFriends,
  mockNearby,
  mockNotifications,
  mockRequests,
  mockScene,
  MOCK_NOW,
} from './mockData';
import { NotificationCard } from './NotificationCard';
import { NotificationsPanel } from './NotificationsPanel';
import { ModalTarget, PlaceModal } from './PlaceModal';
import { SocialPanel, SocialPanelProps } from './SocialPanel';
import type { MenuSection } from './drawerState';
import type { SocialState } from './social';
import type {
  DiscoverFeed,
  MenuNotification,
  NotificationsResult,
} from './types';
import type { Loaded } from './useLoad';
import { Dialog, LinearFill, u } from '@dcl/ui-native';
import { StyleSheet, View } from 'react-native';

const noop = () => {};
const asyncNoop = () => Promise.resolve();
const feed: DiscoverFeed = {
  featured: mockFeatured,
  gameJam: [],
  events: mockEvents,
  featuredEvents: ['event-2'],
};
const ready = <T,>(data: T): Loaded<T> => ({ status: 'ready', data });

const discoverProps: DiscoverPanelProps = {
  scene: mockScene,
  feed: ready(feed),
  now: MOCK_NOW,
  onPlace: noop,
  onEvent: noop,
  onExploreMore: noop,
  onKebab: noop,
  onRetry: noop,
};

const social = (
  over: Partial<Extract<SocialState, { status: 'ready' }>> = {},
): SocialState => ({
  status: 'ready',
  friends: mockFriends,
  requests: mockRequests,
  nearby: mockNearby,
  ...over,
});
const actions = {
  jump: noop,
  accept: noop,
  decline: noop,
  cancel: noop,
  add: noop,
  unblock: noop,
  retry: noop,
};
const socialProps = (
  state: SocialState,
  over: Partial<SocialPanelProps> = {},
): SocialPanelProps => ({ state, actions, ...over });

const notificationsProps = (result: Loaded<NotificationsResult>) => ({
  result,
  now: MOCK_NOW,
  onOpen: noop,
  onReadAll: noop,
  onRetry: noop,
});

const drawer = (section: MenuSection, panel: ReactNode) => (
  <Backdrop>
    <MenuDrawerView
      section={section}
      unreadNotifications
      onSelect={noop}
      onExit={noop}
      onClose={noop}
    >
      {panel}
    </MenuDrawerView>
  </Backdrop>
);

const landscape = (
  id: string,
  title: string,
  render: () => ReactElement,
  settleMs = 600,
) => registerPreview(id, { title, orientation: 'landscape', render, settleMs });

const M = 'menu__';
const discover = (over: Partial<DiscoverPanelProps> = {}) => (
  <DiscoverPanel {...discoverProps} {...over} />
);
const base = () => drawer('discover', discover());
const kebab = () => drawer('discover', discover({ initialKebabOpen: true }));

landscape(`${M}discover__367-5030`, 'Discover drawer', base);
landscape(
  'extra/menu-exit-rail__1765-13404',
  'Discover drawer: rail with Exit (1765:13404)',
  base,
);
landscape(`${M}discover__1351-15367`, 'Discover drawer (place next)', base);
landscape(`${M}discover__888-16872`, 'Discover drawer: scrolled', () =>
  drawer('discover', discover({ scrolledToEnd: true })),
);
landscape(`${M}discover-menu-open__609-3721`, 'Discover kebab', kebab);
landscape(`${M}discover-event__1511-6307`, 'Discover drawer: events only', () =>
  drawer('discover', discover({ feed: ready({ ...feed, featured: [] }) })),
);
['893-15236', '893-15568', '894-17477'].forEach(node =>
  landscape(`${M}discover-menu-open__${node}`, `Discover kebab ${node}`, kebab),
);

landscape(
  'extra/menu-discover-respawn',
  'Discover kebab: Reload (1625:9605)',
  kebab,
);
landscape(
  'extra/menu-reload-confirmation',
  'Reload scene confirmation (1625:9706)',
  () => (
    <Backdrop>
      <Dialog
        visible
        title={t('MODAL_RELOAD_SCENE_TITLE')}
        body={t('MODAL_RELOAD_SCENE_BODY')}
        onRequestClose={noop}
        buttons={[
          { label: t('COMMON_CANCEL'), tone: 'secondary', onPress: noop },
          { label: t('MODAL_RELOAD_SCENE_PRIMARY'), onPress: noop },
        ]}
      />
    </Backdrop>
  ),
);

landscape(
  'extra/menu-exit-leave__1767-20808',
  'Leave scene modal (1767:20808)',
  () => (
    <>
      <View style={[StyleSheet.absoluteFill, behindSheet]}>
        {drawer('discover', discover())}
      </View>
      <ExitSceneModal
        sceneName="Genesis Plaza"
        openedFrom="navbar"
        onStay={noop}
        onLeave={noop}
      />
    </>
  ),
);

const modal = (target: ModalTarget, reminderSet = false, guest = false) => (
  <Backdrop>
    <PlaceModal
      target={target}
      now={MOCK_NOW}
      reminderSet={reminderSet}
      guest={guest}
      onClose={noop}
      onJumpIn={noop}
      onToggleReminder={noop}
    />
  </Backdrop>
);
const placeTarget: ModalTarget = { kind: 'place', place: mockFeatured[0] };
const live: ModalTarget = {
  kind: 'event',
  event: mockEvents[0],
  featured: true,
};
const soon: ModalTarget = {
  kind: 'event',
  event: mockEvents[1],
  featured: true,
};

landscape(`${M}discover-place__1351-15649`, 'Place modal', () =>
  modal(placeTarget),
);
landscape(`${M}discover-event-live__1511-6210`, 'Event modal: live', () =>
  modal(live),
);
landscape(
  `${M}discover-event-reminder__1525-5237`,
  'Event modal: remind me',
  () => modal(soon),
);
landscape(
  `${M}discover-event-set__1525-5303`,
  'Event modal: reminder set',
  () => modal(soon, true),
);
landscape('extra/menu-event-guest', 'Event modal: guest', () =>
  modal(soon, false, true),
);
landscape('extra/menu-discover-loading', 'Discover drawer: loading', () =>
  drawer('discover', discover({ feed: { status: 'loading' } })),
);
landscape('extra/menu-discover-error', 'Discover drawer: error', () =>
  drawer('discover', discover({ feed: { status: 'error' } })),
);

const socialDrawer = (props: SocialPanelProps) =>
  drawer('social', <SocialPanel {...props} />);

// The frames' data: two online friends (the second in the viewer's place), one blocked, two of each request.
const [online, samePlace] = mockFriends;
const frameFriends = [
  online,
  samePlace,
  { ...mockFriends[5], place: online.place },
];
const frameRequests = [
  ...mockRequests,
  { ...mockRequests[2], address: `${mockRequests[2].address}1` },
];
const frame = (over: Partial<Extract<SocialState, { status: 'ready' }>> = {}) =>
  social({ friends: frameFriends, requests: frameRequests, ...over });
const received = mockRequests[0].address;

landscape(`${M}social__1787-9328`, 'Social: friends', () =>
  socialDrawer(socialProps(frame())),
);
landscape(`${M}social-request__1787-9354`, 'Social: requests', () =>
  socialDrawer(socialProps(frame(), { initialTab: 'requests' })),
);
landscape(
  `${M}social-request-accept__1787-9384`,
  'Social: accept pressed',
  () =>
    socialDrawer(
      socialProps(frame(), {
        initialTab: 'requests',
        forcePressed: { address: received, kind: 'accept' },
      }),
    ),
);
landscape(
  `${M}social-request-decline__1787-9414`,
  'Social: decline pressed',
  () =>
    socialDrawer(
      socialProps(frame(), {
        initialTab: 'requests',
        forcePressed: { address: received, kind: 'decline' },
      }),
    ),
);
landscape(`${M}social-nearby__1787-9444`, 'Social: nearby', () =>
  socialDrawer(socialProps(frame(), { initialTab: 'nearby' })),
);
landscape(
  `${M}social-nearby__1787-9477`,
  'Social: new player (opens on nearby)',
  () => socialDrawer(socialProps(frame({ friends: [] }))),
);
landscape(`${M}social__1787-9505`, 'Social: no friends', () =>
  socialDrawer(socialProps(frame({ friends: [] }), { initialTab: 'friends' })),
);
landscape(`${M}social-request__1787-9528`, 'Social: no requests', () =>
  socialDrawer(
    socialProps(frame({ requests: [] }), { initialTab: 'requests' }),
  ),
);
landscape(`${M}social-nearby__1787-9551`, 'Social: no one nearby', () =>
  socialDrawer(socialProps(frame({ nearby: [] }), { initialTab: 'nearby' })),
);
landscape(`${M}social__1787-9577`, 'Social: sections collapsed', () =>
  socialDrawer(
    socialProps(frame(), {
      initialCollapsed: ['online', 'offline', 'blocked'],
    }),
  ),
);
landscape(
  `${M}social-collapesedsection__1787-9602`,
  'Social: empty sections start collapsed',
  () => socialDrawer(socialProps(frame({ friends: [online, samePlace] }))),
);
// Nearby shows everyone: a friend has no button, a sent request shows Pending, the rest Add Friend.
const [nearbyFriend, nearbySent] = [mockFriends[0], mockRequests[2]];
landscape('extra/menu-social-nearby-states', 'Social: nearby row states', () =>
  socialDrawer(
    socialProps(
      frame({
        nearby: [
          { ...nearbyFriend, place: 'Genesis Plaza' },
          { ...nearbySent, place: 'Genesis Plaza' },
          { ...mockNearby[0], place: 'Genesis Plaza' },
          { ...mockNearby[1], place: 'Genesis Plaza' },
        ],
      }),
      { initialTab: 'nearby' },
    ),
  ),
);
landscape('extra/menu-social-offline', 'Social: offline friends', () =>
  socialDrawer(socialProps(social(), { initialCollapsed: ['online'] })),
);
landscape('extra/menu-social-loading', 'Social: loading', () =>
  socialDrawer(socialProps({ status: 'loading' })),
);
landscape('extra/menu-social-error', 'Social: error', () =>
  socialDrawer(socialProps({ status: 'error' })),
);
landscape('extra/menu-social-guest', 'Social: guest', () =>
  socialDrawer(socialProps({ status: 'guest' })),
);

const notifications = (result: Loaded<NotificationsResult>) =>
  drawer(
    'notifications',
    <NotificationsPanel {...notificationsProps(result)} />,
  );
const byType = (type: MenuNotification['type']) => ({
  ...mockNotifications.find(n => n.type === type)!,
  read: false,
});
/** The rows the frames draw, with their copy; the player avatars take the default periwinkle. */
const frameRow = {
  item: { ...byType('reward'), subject: '[Name wearables]' },
  event: byType('event'),
  accepted: { ...byType('friendship_accepted'), avatarColor: undefined },
  request: { ...byType('friendship_request'), avatarColor: undefined },
};
type FrameRow = keyof typeof frameRow;
const rows = (order: FrameRow[], read: FrameRow[] = []) =>
  ready<NotificationsResult>({
    status: 'ok',
    items: order.map(key => ({ ...frameRow[key], read: read.includes(key) })),
  });
const allRows: FrameRow[] = ['item', 'event', 'accepted', 'request'];

landscape(`${M}notifications__1787-11384`, 'Notifications', () =>
  notifications(rows(allRows)),
);
landscape(
  `${M}notifications-read-all__1787-11400`,
  'Notifications-Read-all: all read',
  () => notifications(rows(allRows, allRows)),
);
landscape(
  `${M}notifications-read-all__1787-11416`,
  'Notifications-Read-all: some read',
  () =>
    notifications(
      rows(['accepted', 'event', 'item', 'request'], ['item', 'request']),
    ),
);
landscape('extra/menu-notifications-empty', 'Notifications: empty', () =>
  notifications(ready({ status: 'ok', items: [] })),
);
landscape('extra/menu-notifications-guest', 'Notifications: guest', () =>
  notifications(ready({ status: 'guest' })),
);
landscape('extra/menu-notifications-error', 'Notifications: error', () =>
  notifications(ready({ status: 'error' })),
);
landscape('extra/menu-notifications-loading', 'Notifications: loading', () =>
  notifications({ status: 'loading' }),
);

const card = (item: MenuNotification) => () =>
  (
    <View style={styles.cardStage}>
      <LinearFill
        angle={135}
        stops={[
          { offset: 0, color: '#691FA9' },
          { offset: 1, color: '#460F6F' },
        ]}
      />
      <View style={styles.card}>
        <NotificationCard item={item} now={MOCK_NOW} onPress={noop} />
      </View>
    </View>
  );
landscape(
  `${M}notifications__891-8628`,
  'Notification: friend accepted',
  card(frameRow.accepted),
);
landscape(
  `${M}notifications__891-6976`,
  'Notification: friend request',
  card(frameRow.request),
);
landscape(
  `${M}notifications__891-6977`,
  'Notification: event',
  card(frameRow.event),
);
landscape(
  `${M}notifications__891-6978`,
  'Notification: reward',
  card(frameRow.item),
);
landscape(
  'extra/menu-notification-generic',
  'Notification: generic fallback',
  card(byType('other')),
);

const bug =
  (sent = false) =>
  () =>
    (
      <View style={styles.portrait}>
        <LinearFill
          stops={[
            { offset: 0, color: '#7B27B8' },
            { offset: 1, color: '#460F6F' },
          ]}
        />
        <BugReportModal
          capture={() => Promise.resolve('mock://world-capture.jpg')}
          onSubmit={asyncNoop}
          onClose={noop}
          sent={sent}
          initial={{
            category: null,
            description: '',
            screenshots: ['mock://world-capture.jpg'],
          }}
        />
      </View>
    );
registerPreview(`${M}settings-account__893-16220`, {
  title: 'Bug report (portrait)',
  orientation: 'portrait',
  render: bug(),
});
registerPreview('extra/menu-bug-sent', {
  title: 'Bug report: sent',
  orientation: 'portrait',
  render: bug(true),
});

registerAlias(
  `${M}discover-share__893-14904`,
  `${M}discover-place__1351-15649`,
  'landscape',
  'Native OS share sheet (shareScene) over the place modal',
);
registerAlias(
  `${M}report-content-form__894-16932`,
  'settings-revamp__settings-account-upgraded__1398-7378',
  'portrait',
  'External Google Form in the browser (REPORT_CONTENT_URL), not RN UI; opened from Report Content',
);

const styles = StyleSheet.create({
  cardStage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { width: u(264) },
  portrait: { flex: 1 },
});
