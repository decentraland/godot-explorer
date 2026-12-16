import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { AppState, BackHandler, Linking, StyleSheet, View } from 'react-native';
import { trackClick } from '../analytics';
import { core } from '../core';
import { Control } from '../core/native';
import type { DiscoverEvent, Place } from '../discover/api';
import { useOptionalNav } from '../app/NavProvider';
import { DiscoverScreen } from '../discover/DiscoverScreen';
import { behindSheet, SHEET_ROUTES } from '../discover/SheetShell';
import { isReminded, setReminded } from '../discover/catalog';
import { recordPlayed } from '../discover/history';
import { toggleEventReminder } from '../discover/reminders';
import { useToast } from '@dcl/ui-native';
import { t } from '../i18n';
import { setOrientation } from '../platform/orientation';
import { useOwnPicture } from '../profile/useOwnPicture';
import { modalApi } from '../modals/bridge';
import { enterPlaceChecked } from '../modals/destination';
import { getMenuApi } from './api';
import { GuestError } from './coreNotificationsApi';
import { BugReportModal } from './BugReportModal';
import { DiscoverPanel } from './DiscoverPanel';
import {
  clearPending,
  closeMenu,
  MenuSection,
  selectSection,
  useDrawerState,
} from './drawerState';
import { MenuDrawerView } from './MenuDrawerView';
import { NotificationsPanel } from './NotificationsPanel';
import {
  markAllRead,
  markRead,
  notificationTarget,
  unreadCount,
} from './notifications';
import { ModalTarget, PlaceModal } from './PlaceModal';
import { REPORT_CONTENT_URL, shareScene } from './share';
import { showsEdit, socialReducer, type SocialEdit } from './social';
import { SocialPanel } from './SocialPanel';
import type { MenuNotification, SceneInfo } from './types';
import { useLoad } from './useLoad';

type Overlay =
  | { kind: 'modal'; target: ModalTarget }
  | { kind: 'bug' }
  | { kind: 'discover' }
  | null;

/** Pages that replace the drawer; the shell owns the route stack, so it hands us the navigator. */
export type Navigate = (page: 'backpack' | 'settings' | 'profile') => void;

export function jumpTo(place: Place): void {
  closeMenu();
  recordPlayed(place);
  enterPlaceChecked(place).catch(() => undefined);
}

/** "Stuck somewhere?" (#3229): RELOAD reloads the place behind the loading screen, and the engine
 * puts the player back on the scene's spawn point. */
function askReloadScene(): void {
  closeMenu();
  modalApi()?.show({
    key: 'reload-scene',
    title: t('MODAL_RELOAD_SCENE_TITLE'),
    body: t('MODAL_RELOAD_SCENE_BODY'),
    buttons: [
      { label: t('COMMON_CANCEL'), tone: 'secondary' },
      {
        label: t('MODAL_RELOAD_SCENE_PRIMARY'),
        onPress: () => {
          trackClick('reload', 'DISCOVER_IN_GAME', { details: 'reload' });
          core().control(new Control.ReloadScene());
        },
      },
    ],
  });
}

/** A web page opened from the world comes up in portrait; the world turns back to landscape once the
 * player returns to the app. */
function openInPortrait(url: string): void {
  setOrientation('portrait');
  let left = false;
  const sub = AppState.addEventListener('change', state => {
    if (state !== 'active') {
      left = true;
    } else if (left) {
      sub.remove();
      setOrientation('landscape');
    }
  });
  Linking.openURL(url).catch(() => {
    sub.remove();
    setOrientation('landscape');
  });
}

function OpenDrawer({ navigate }: { navigate: Navigate }) {
  const api = getMenuApi();
  const toast = useToast();
  const {
    section,
    socialTab,
    pending: pendingNotification,
  } = useDrawerState();
  const now = useMemo(() => Date.now(), []);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const edits = useRef(0);
  // The modal of an event asks the service whether the player has its reminder, as 1.x did.
  const modalEventId =
    overlay?.kind === 'modal' && overlay.target.kind === 'event'
      ? overlay.target.event.id
      : '';
  useEffect(() => {
    if (!modalEventId) {
      return;
    }
    const seen = edits.current;
    let current = true;
    api
      .eventReminder(modalEventId)
      .then(on => {
        // A toggle made while the answer was on its way is newer than it.
        if (current && edits.current === seen) {
          setReminded(modalEventId, on);
          refresh();
        }
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [api, modalEventId]);

  const scene = useLoad<SceneInfo>(api.scene);
  const feed = useLoad(api.discover);
  const notes = useLoad(api.notifications);
  const ownPicture = useOwnPicture();
  const [social, dispatch] = useReducer(socialReducer, { status: 'loading' });
  // Edits not yet in the lists the service returns: a reload after one write, read before the next
  // write landed, would otherwise bring that row back for a moment.
  const pending = useRef<SocialEdit[]>([]);

  const loadSocial = useCallback(
    (silent = false) => {
      if (!silent) {
        dispatch({ type: 'loading' });
      }
      api
        .social()
        .then(data => {
          pending.current = pending.current.filter(
            edit => !showsEdit(data, edit),
          );
          dispatch({ type: 'loaded', data, pending: pending.current });
        })
        .catch(error => {
          if (silent) {
            return;
          }
          dispatch({ type: error instanceof GuestError ? 'guest' : 'failed' });
        });
    },
    [api],
  );
  useEffect(() => loadSocial(), [loadSocial]);
  useEffect(
    () =>
      api.subscribeSocial(change => {
        if (change === 'friends') {
          loadSocial(true);
          return;
        }
        api
          .socialNearby()
          .then(nearby =>
            dispatch({ type: 'nearby', nearby, pending: pending.current }),
          )
          .catch(() => undefined);
      }),
    [api, loadSocial],
  );

  const items =
    notes.state.status === 'ready' && notes.state.data.status === 'ok'
      ? notes.state.data.items
      : [];
  const events = feed.state.status === 'ready' ? feed.state.data : null;

  const openEvent = (event: DiscoverEvent) =>
    setOverlay({
      kind: 'modal',
      target: {
        kind: 'event',
        event,
        featured: events?.featuredEvents.includes(event.id) ?? false,
      },
    });

  const withPortrait = (next: Overlay) => {
    setOverlay(next);
    setOrientation('portrait');
  };
  const leavePortrait = () => {
    setOverlay(null);
    setOrientation('landscape');
  };
  // Explore more hands the screen back to the world, not to the drawer it was opened from.
  const leaveDiscover = () => {
    leavePortrait();
    closeMenu();
  };
  // Discover, and the bug form over it, cover the whole world.
  const inDiscover = overlay?.kind === 'discover' || overlay?.kind === 'bug';
  const backClosesMenu = overlay?.kind === 'discover';
  useEffect(() => {
    if (!inDiscover) {
      return;
    }
    // Discover hides the whole world: the engine stops drawing it meanwhile.
    core().control(new Control.WorldCovered({ covered: true }));
    return () => core().control(new Control.WorldCovered({ covered: false }));
  }, [inDiscover]);
  useEffect(() => {
    if (!inDiscover) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setOverlay(null);
      setOrientation('landscape');
      if (backClosesMenu) {
        closeMenu();
      }
      return true;
    });
    return () => sub.remove();
  }, [inDiscover, backClosesMenu]);

  const select = (next: MenuSection) => {
    // The icon of the panel that is open closes the menu, like a tap outside it.
    if (next === section) {
      closeMenu();
      return;
    }
    if (next === 'backpack' || next === 'settings' || next === 'profile') {
      closeMenu();
      navigate(next);
      return;
    }
    selectSection(next);
  };

  const openNotification = (item: MenuNotification) => {
    notes.mutate(data =>
      data.status === 'ok'
        ? { status: 'ok', items: markRead(data.items, item.id) }
        : data,
    );
    api.markRead(item.id).catch(() => {
      notes.reload();
      toast(t('MENU_ACTION_FAILED'));
    });
    const target = notificationTarget(item);
    if (target && 'eventId' in target) {
      const event = events?.events.find(e => e.id === target.eventId);
      if (event) {
        openEvent(event);
      }
    } else if (target?.section === 'social') {
      selectSection('social', target.tab);
    } else if (target?.section === 'backpack') {
      select('backpack');
    }
  };
  const openLatest = useRef(openNotification);
  openLatest.current = openNotification;
  // The HUD toast's notification waits for the list, so the read mark sticks, and an event's for the
  // feed that holds the event.
  const pendingTarget = pendingNotification
    ? notificationTarget(pendingNotification)
    : null;
  const pendingReady =
    notes.state.status !== 'loading' &&
    !(
      pendingTarget &&
      'eventId' in pendingTarget &&
      feed.state.status === 'loading'
    );
  useEffect(() => {
    if (pendingNotification && pendingReady) {
      clearPending();
      openLatest.current(pendingNotification);
    }
  }, [pendingNotification, pendingReady]);

  const social$ =
    (
      run: (address: string) => Promise<void>,
      action: 'accepted' | 'removed' | 'requested' | 'unblocked',
    ) =>
    (address: string) => {
      const edit: SocialEdit = { type: action, address };
      pending.current = [...pending.current, edit];
      dispatch(edit);
      run(address).catch(() => {
        pending.current = pending.current.filter(e => e !== edit);
        loadSocial();
        toast(t('MENU_ACTION_FAILED'));
      });
    };

  const panel = () => {
    switch (section) {
      case 'social':
        return (
          <SocialPanel
            key={socialTab}
            state={social}
            initialTab={socialTab}
            actions={{
              jump: address => {
                closeMenu();
                api.jumpToFriend(address).catch(() => undefined);
              },
              accept: social$(api.acceptRequest, 'accepted'),
              decline: social$(api.rejectRequest, 'removed'),
              cancel: social$(api.cancelRequest, 'removed'),
              add: social$(api.sendRequest, 'requested'),
              unblock: social$(api.unblock, 'unblocked'),
              retry: () => loadSocial(),
            }}
          />
        );
      case 'notifications':
        return (
          <NotificationsPanel
            result={notes.state}
            now={now}
            onOpen={id => {
              const item = items.find(n => n.id === id);
              if (item) {
                openNotification(item);
              }
            }}
            onRetry={notes.reload}
            onReadAll={() => {
              notes.mutate(data =>
                data.status === 'ok'
                  ? { status: 'ok', items: markAllRead(data.items) }
                  : data,
              );
              api.markAllRead().catch(() => {
                notes.reload();
                toast(t('MENU_ACTION_FAILED'));
              });
            }}
          />
        );
      default:
        return (
          <DiscoverPanel
            scene={scene.state.status === 'ready' ? scene.state.data : null}
            feed={feed.state}
            now={now}
            onPlace={place =>
              setOverlay({ kind: 'modal', target: { kind: 'place', place } })
            }
            onEvent={openEvent}
            onExploreMore={() => withPortrait({ kind: 'discover' })}
            onRetry={feed.reload}
            onKebab={action => {
              if (action === 'reload') {
                askReloadScene();
              } else if (action === 'share' && scene.state.status === 'ready') {
                shareScene(scene.state.data);
              } else if (action === 'reportContent') {
                openInPortrait(REPORT_CONTENT_URL);
              } else if (action === 'reportBug') {
                withPortrait({ kind: 'bug' });
              }
            }}
          />
        );
    }
  };

  const sheetOpen = SHEET_ROUTES.includes(useOptionalNav()?.route.name ?? '');
  const discover = (
    <View style={[StyleSheet.absoluteFill, sheetOpen && behindSheet]}>
      <DiscoverScreen
        onBack={leaveDiscover}
        onJumpIn={place => {
          setOrientation('landscape');
          jumpTo(place);
        }}
      />
    </View>
  );

  const renderOverlay = () => {
    if (overlay?.kind === 'discover') {
      return discover;
    }
    if (overlay?.kind === 'bug') {
      // Portrait has no world to show behind the form: Discover stands in for it.
      return (
        <View style={StyleSheet.absoluteFill}>
          {discover}
          <BugReportModal
            capture={api.captureScreenshot}
            onSubmit={form =>
              api.submitBugReport({
                category: form.category ?? '',
                description: form.description,
                screenshots: form.screenshots,
              })
            }
            onClose={leavePortrait}
          />
        </View>
      );
    }
    if (overlay?.kind === 'modal') {
      const target = overlay.target;
      const id = target.kind === 'event' ? target.event.id : '';
      const set = isReminded(id);
      return (
        <PlaceModal
          target={target}
          now={now}
          guest={api.isGuest()}
          reminderSet={set}
          onClose={closeMenu}
          onJumpIn={jumpTo}
          onToggleReminder={() => {
            if (target.kind !== 'event') {
              return;
            }
            edits.current += 1;
            setReminded(id, !set);
            refresh();
            toggleEventReminder(api, target.event, !set).catch(() => {
              setReminded(id, set);
              refresh();
              toast(t('DISCOVER_ACTION_FAILED'));
            });
          }}
        />
      );
    }
    return null;
  };

  // Discover covers the whole screen: the drawer under it would only hold its images in memory.
  // As 1.x collapsed the navbar before the teleport modal: the card's modal stands alone over the
  // world, and closing it leaves the menu closed.
  if (inDiscover || overlay?.kind === 'modal') {
    return <View style={StyleSheet.absoluteFill}>{renderOverlay()}</View>;
  }
  return (
    <MenuDrawerView
      avatarUri={ownPicture}
      section={section}
      unreadNotifications={unreadCount(items) > 0}
      onSelect={select}
      onClose={closeMenu}
      overlay={renderOverlay()}
    >
      {panel()}
    </MenuDrawerView>
  );
}

/** The world's `worldDrawer` slot: nothing while closed, the drawer while `openMenu()` is active. */
export function MenuDrawer({ navigate }: { navigate: Navigate }) {
  const { open } = useDrawerState();
  return open ? (
    <OpenDrawer navigate={navigate} />
  ) : (
    <View style={styles.none} pointerEvents="none" />
  );
}

const styles = StyleSheet.create({ none: { height: 0 } });
