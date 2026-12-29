import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import {
  AppText,
  colors,
  EmptyState,
  FriendAction,
  FriendRow,
  FriendRowSkeleton,
  IconName,
  SectionCollapsible,
  space,
  Tabs,
  u,
} from '@dcl/ui-native';
import { I18nKey, t } from '../i18n';
import {
  defaultTab,
  groupFriends,
  groupRequests,
  SocialState,
  SocialTab,
  tabBadges,
} from './social';
import type { Person } from './types';

export type SocialActions = {
  jump: (address: string) => void;
  accept: (address: string) => void;
  decline: (address: string) => void;
  cancel: (address: string) => void;
  add: (address: string) => void;
  unblock: (address: string) => void;
  retry: () => void;
};

export type SocialPanelProps = {
  state: SocialState;
  actions: SocialActions;
  /** Without one the panel opens on `defaultTab`. */
  initialTab?: SocialTab;
  /** Gallery states. */
  initialCollapsed?: string[];
  forcePressed?: { address: string; kind: 'accept' | 'decline' };
  /** Opens a player's profile; absent leaves the rows inert. */
  onProfile?: (address: string) => void;
};

function Row({
  person,
  place = person.place,
  offline,
  action,
  onPress,
}: {
  person: Person;
  place?: string;
  offline?: boolean;
  action?: FriendAction;
  onPress?: () => void;
}) {
  return (
    <FriendRow
      name={person.name}
      place={place}
      avatarUri={person.avatar || undefined}
      avatarBackdrop={person.color}
      nameColor={person.color}
      verified={person.claimed}
      offline={offline}
      action={action}
      onPress={onPress}
    />
  );
}

function Message({
  icon,
  title,
  body,
  retry,
}: {
  icon: IconName;
  title: I18nKey;
  body: I18nKey;
  retry?: () => void;
}) {
  return (
    <View style={styles.message}>
      <EmptyState
        size="sm"
        icon={icon}
        title={t(title)}
        body={t(body)}
        actionLabel={retry && t('MENU_RETRY')}
        onAction={retry}
      />
    </View>
  );
}

function Loading() {
  return (
    <>
      {[0, 1, 2, 3].map(i => (
        <FriendRowSkeleton key={i} />
      ))}
    </>
  );
}

export function SocialPanel({
  state,
  actions,
  initialTab,
  initialCollapsed = [],
  forcePressed,
  onProfile,
}: SocialPanelProps) {
  const [picked, setPicked] = useState(initialTab);
  const tab = picked ?? defaultTab(state);
  // The first lists decide the default; a later reload must not move the tab under the player.
  const settled = state.status === 'ready' ? tab : undefined;
  useEffect(() => {
    if (picked === undefined && settled) {
      setPicked(settled);
    }
  }, [picked, settled]);
  // Sections the player opened or closed; the rest start open unless they are empty.
  const [toggled, setToggled] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(initialCollapsed.map(key => [key, false])),
  );
  const badges = tabBadges(state);
  const scroll = useRef<ScrollView>(null);
  useLayoutEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [tab]);

  const section = (key: string, title: I18nKey, rows: ReactNode[]) => {
    const expanded = toggled[key] ?? rows.length > 0;
    return (
      <SectionCollapsible
        key={key}
        title={t(title)}
        count={rows.length}
        expanded={expanded}
        onToggle={() => setToggled(prev => ({ ...prev, [key]: !expanded }))}
      >
        {rows}
      </SectionCollapsible>
    );
  };

  const profile = (address: string) =>
    onProfile ? () => onProfile(address) : undefined;

  const friends = (s: Extract<SocialState, { status: 'ready' }>) => {
    if (s.friends.length === 0) {
      return (
        <Message
          icon="peopleHeart"
          title="MENU_SOCIAL_NO_FRIENDS"
          body="MENU_SOCIAL_NO_FRIENDS_BODY"
        />
      );
    }
    const { online, offline, blocked } = groupFriends(s.friends);
    return [
      section(
        'online',
        'MENU_SOCIAL_ONLINE',
        online.map(f => (
          <Row
            key={f.address}
            person={f}
            onPress={profile(f.address)}
            action={{
              kind: 'jumpIn',
              label: t('MENU_JUMP_TO_FRIEND', { name: f.name }),
              disabled: f.samePlace,
              onPress: () => actions.jump(f.address),
            }}
          />
        )),
      ),
      section(
        'offline',
        'MENU_SOCIAL_OFFLINE',
        offline.map(f => (
          <Row
            key={f.address}
            person={f}
            offline
            onPress={profile(f.address)}
          />
        )),
      ),
      section(
        'blocked',
        'MENU_SOCIAL_BLOCKED',
        blocked.map(f => (
          <Row
            key={f.address}
            person={f}
            onPress={profile(f.address)}
            action={{
              kind: 'unblock',
              label: t('MENU_SOCIAL_UNBLOCK'),
              onPress: () => actions.unblock(f.address),
            }}
          />
        )),
      ),
    ];
  };

  const requests = (s: Extract<SocialState, { status: 'ready' }>) => {
    if (s.requests.length === 0) {
      return (
        <Message
          icon="peopleHeart"
          title="MENU_SOCIAL_NO_REQUESTS"
          body="MENU_SOCIAL_NO_REQUESTS_BODY"
        />
      );
    }
    const { received, sent } = groupRequests(s.requests);
    return [
      section(
        'received',
        'MENU_SOCIAL_RECEIVED',
        received.map(r => (
          <Row
            key={r.address}
            person={r}
            onPress={profile(r.address)}
            action={{
              kind: 'request',
              acceptLabel: t('MENU_ACCEPT'),
              declineLabel: t('MENU_DECLINE'),
              onAccept: () => actions.accept(r.address),
              onDecline: () => actions.decline(r.address),
              pressed:
                forcePressed?.address === r.address
                  ? forcePressed.kind
                  : undefined,
            }}
          />
        )),
      ),
      section(
        'sent',
        'MENU_SOCIAL_SENT',
        sent.map(r => (
          <Row
            key={r.address}
            person={r}
            onPress={profile(r.address)}
            action={{
              kind: 'cancel',
              label: t('MENU_CANCEL_REQUEST'),
              onPress: () => actions.cancel(r.address),
            }}
          />
        )),
      ),
    ];
  };

  const nearbyAction = (
    s: Extract<SocialState, { status: 'ready' }>,
    p: Person,
  ): FriendAction | undefined => {
    if (s.friends.some(f => f.address === p.address)) {
      return undefined;
    }
    const request = s.requests.find(r => r.address === p.address);
    if (request?.direction === 'received') {
      return {
        kind: 'request',
        acceptLabel: t('MENU_ACCEPT'),
        declineLabel: t('MENU_DECLINE'),
        onAccept: () => actions.accept(p.address),
        onDecline: () => actions.decline(p.address),
      };
    }
    if (request) {
      return {
        kind: 'pending',
        label: t('MENU_SOCIAL_PENDING'),
        // Inert until design rules whether Pending is a status or a cancel; Requests > Sent cancels.
        onPress: () => undefined,
      };
    }
    return {
      kind: 'addFriend',
      label: t('MENU_SOCIAL_ADD_FRIEND'),
      onPress: () => actions.add(p.address),
    };
  };

  const nearby = (s: Extract<SocialState, { status: 'ready' }>) => {
    if (s.nearby.length === 0) {
      return (
        <Message
          icon="peopleHeart"
          title="MENU_SOCIAL_NO_NEARBY"
          body="MENU_SOCIAL_NO_NEARBY_BODY"
        />
      );
    }
    return s.nearby.map(p => (
      <Row
        key={p.address}
        person={p}
        action={nearbyAction(s, p)}
        onPress={profile(p.address)}
      />
    ));
  };

  const body = () => {
    switch (state.status) {
      case 'loading':
        return <Loading />;
      case 'error':
        return (
          <Message
            icon="wifiOff"
            title="MENU_SOCIAL_ERROR"
            body="MENU_SOCIAL_ERROR_BODY"
            retry={actions.retry}
          />
        );
      case 'guest':
        return (
          <Message
            icon="lock"
            title="MENU_SOCIAL_GUEST"
            body="MENU_SOCIAL_GUEST_BODY"
          />
        );
      default:
        return { friends, requests, nearby }[tab](state);
    }
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <AppText variant="Header/Title Landscape" style={styles.title}>
          {t('MENU_SOCIAL')}
        </AppText>
      </View>
      <Tabs<SocialTab>
        items={[
          { key: 'friends', label: t('MENU_SOCIAL_TAB_FRIENDS') },
          {
            key: 'requests',
            label: t('MENU_SOCIAL_TAB_REQUESTS'),
            badge: badges.requests > 0,
          },
          {
            key: 'nearby',
            label: t('MENU_SOCIAL_TAB_NEARBY'),
            count: badges.nearby || undefined,
          },
        ]}
        active={tab}
        onChange={setPicked}
      />
      <ScrollView
        ref={scroll}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews={false}
        contentContainerStyle={styles.list}
      >
        {body()}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  // Figma Menu/Drawer `Content`: 32 px from the top, 48 px sides, 24 px between header, tabs and list.
  root: {
    flex: 1,
    paddingTop: space.xl,
    paddingHorizontal: space['2xl'],
    gap: space.lg,
  },
  header: { height: u(27), justifyContent: 'flex-end' },
  title: { color: colors.snow },
  // The frames space sections and Nearby rows 14 px apart but stack a section's rows flush.
  list: { gap: space['14'], paddingBottom: space.xl },
  message: { paddingTop: space['80'] },
});
