import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  Keyboard,
  Linking,
  PixelRatio,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HudCircleButton, u } from '@dcl/ui-native';
import { Control } from '../core/native';
import { worldRealm } from '../discover/api';
import { t } from '../i18n';
import { getSettingsApi } from '../settings/api';
import { getHudApi } from './activeApi';
import { ChatPanel } from './ChatPanel';
import { Segment } from './chatModel';
import { ControlsOverlay } from '../ftue/ControlsOverlay';
import { dismissControls, ftueTuning, useFtue } from '../ftue/store';
import { GESTURE_STEPS } from '../ftue/tutorial';
import type { HudApi } from './hudApi';
import {
  emitIntent,
  setChatOpen,
  setUiHidden,
  useMenuOpen,
  useUiHidden,
} from './hudSignals';
import { HudUiState, hudReducer, initialHud } from './hudState';
import { HUD_SIZES, hudInsets } from './layout';
import { useWorldCovered } from '../platform/PortraitOverWorld';
import { LinkDialogs } from './LinkDialogs';
import { MenuButton } from './MenuButton';
import { NotificationList } from './NotificationList';
import { ROW_LIFETIME_MS } from './notifications';
import { TOAST_SHOW_MS } from './notificationToasts';
import { NotificationToast } from './NotificationToast';
import type { ChatProfile } from './types';
import { fullName, useChatFeed } from './useChatFeed';
import { useNotificationRows } from './useNotificationRows';
import { useNotificationToasts } from './useNotificationToasts';

/** The RN part of the in-world HUD; joystick and gamepad stay native and untouched under it. */
export function Hud({
  api = getHudApi(),
  initialUi = initialHud,
  rowLifetimeMs = ROW_LIFETIME_MS,
  welcome = true,
  animate = true,
  covered = false,
  toastMs = TOAST_SHOW_MS,
}: {
  api?: HudApi;
  initialUi?: HudUiState;
  rowLifetimeMs?: number;
  welcome?: boolean;
  animate?: boolean;
  toastMs?: number;
  /** Under the loading cover: notification toasts wait, as in 1.x. */
  covered?: boolean;
}) {
  const ins = hudInsets(useSafeAreaInsets());
  const [ui, dispatch] = useReducer(hudReducer, initialUi);
  const menuOpen = useMenuOpen();
  const hiddenByApp = useUiHidden();
  const flowCovers = useWorldCovered();
  const ftue = useFtue();
  // The welcome line would land under the controls overlay's labels.
  const { feed, profiles, own, markRead } = useChatFeed(
    api,
    ui.chat !== 'closed',
    welcome && ftue.decided && !ftue.controls,
  );
  const rows = useNotificationRows(feed.lines, rowLifetimeMs);
  const toasts = useNotificationToasts(api.notifications);
  const [nearby, setNearby] = useState<ChatProfile[]>([]);
  const [pending, setPending] = useState<Segment | null>(null);
  const [closeOnSend, setCloseOnSend] = useState(false);
  // Android keeps the keyboard up over a removed focused input, so it goes down while the field is
  // still mounted.
  const writingRef = useRef(false);
  writingRef.current = ui.chat === 'writing';

  useEffect(() => {
    dispatch({ type: 'menu', open: menuOpen });
  }, [menuOpen]);
  const seenHidden = useRef(hiddenByApp);
  useEffect(() => {
    if (seenHidden.current !== hiddenByApp) {
      seenHidden.current = hiddenByApp;
      dispatch({ type: 'hidden', hidden: hiddenByApp });
    }
  }, [hiddenByApp]);
  useEffect(
    () =>
      api.subscribe(event => {
        if (event.type === 'open_backpack') {
          emitIntent({ type: 'edit_emotes' });
        }
      }),
    [api],
  );
  useEffect(() => setChatOpen(ui.chat !== 'closed'), [ui.chat]);

  useEffect(() => {
    const settings = getSettingsApi();
    const read = () =>
      settings
        .getAll()
        .then(values => setCloseOnSend(values.submit_message_closes_chat))
        .catch(() => {});
    read();
    return settings.subscribe(read);
  }, []);

  useEffect(() => {
    if (ui.chat !== 'writing') {
      return undefined;
    }
    let live = true;
    api
      .nearby()
      .then(list => live && setNearby(list))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [api, ui.chat]);

  const ratio = PixelRatio.get();
  useEffect(() => {
    api.send(
      new Control.SetHudInsets({
        insets: {
          left: Math.round(ins.left * ratio),
          top: Math.round(ins.top * ratio),
          right: Math.round(ins.right * ratio),
          bottom: Math.round(ins.bottom * ratio),
        },
      }),
    );
  }, [api, ins.left, ins.top, ins.right, ins.bottom, ratio]);
  useEffect(() => {
    api.send(new Control.ChatOpen({ open: ui.chat === 'writing' }));
  }, [api, ui.chat]);
  useEffect(() => {
    api.send(new Control.HideUi({ hidden: ui.hidden }));
  }, [api, ui.hidden]);

  const ctx = useMemo(
    () => ({
      names: [...Object.values(profiles), ...nearby].map(fullName),
      myName: own ? fullName(own) : undefined,
    }),
    [profiles, nearby, own],
  );

  const setChat = useCallback(
    (mode: HudUiState['chat']) => {
      if (mode === 'closed' && writingRef.current) {
        Keyboard.dismiss();
      }
      dispatch({ type: 'chat', mode });
      if (mode !== 'closed') {
        markRead();
      }
    },
    [markRead],
  );

  const onLink = (segment: Segment) => {
    if (segment.kind === 'mention') {
      const target = Object.values(profiles).find(
        p => fullName(p) === segment.value,
      );
      if (target) {
        emitIntent({ type: 'open_profile', address: target.address });
      }
    } else {
      setPending(segment);
    }
  };

  const confirm = (segment: Segment) => {
    setPending(null);
    const value = segment.value ?? '';
    if (segment.kind === 'url') {
      Linking.openURL(value);
      return;
    }
    if (segment.kind === 'coord') {
      const [x, y] = value.split(',').map(Number);
      api.send(new Control.Teleport({ parcel: { x, y } }));
    } else {
      api.enterWorld({ realm: worldRealm(value), parcel: { x: 0, y: 0 } });
    }
    setChat('closed');
  };

  // A portrait flow over the world owns the screen: no controls, no "Show UI", no toasts.
  if (flowCovers) {
    return null;
  }
  const gesture = ftue.run !== null && GESTURE_STEPS.includes(ftue.run.step);
  // Hide UI stays on through a replay, but the Chat and Menu steps point at those buttons.
  if (ui.hidden && (ftue.run === null || gesture)) {
    return (
      <View
        style={[styles.corner, { top: ins.top, left: ins.left }]}
        pointerEvents="box-none"
      >
        <HudCircleButton
          icon="close"
          label={t('HUD_SHOW_UI')}
          size={HUD_SIZES.hideUi / 2}
          onPress={() => setUiHidden(false)}
        />
      </View>
    );
  }
  if (ui.menu) {
    return null;
  }

  const below = u(HUD_SIZES.menu / 2 + HUD_SIZES.listGap / 2);
  const chatOpen = ui.chat !== 'closed';
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <View
        style={[styles.corner, { top: ins.top, left: ins.left }]}
        pointerEvents="box-none"
      >
        <View
          style={[styles.group, gesture && styles.gone]}
          pointerEvents={gesture ? 'none' : 'box-none'}
        >
          <MenuButton
            face={own?.face}
            onPress={() => emitIntent({ type: 'open_menu' })}
          />
          <HudCircleButton
            icon="chat"
            activeIcon="chatFilled"
            label={t('HUD_CHAT')}
            size={HUD_SIZES.chat / 2}
            active={chatOpen}
            badge={feed.unread > 0}
            onPress={() => setChat(chatOpen ? 'closed' : 'open')}
          />
        </View>
        {!chatOpen && (
          <NotificationList rows={rows} profiles={profiles} ctx={ctx} />
        )}
      </View>
      {chatOpen && (
        <>
          <Pressable
            accessibilityLabel={t('CHAT_CLOSE')}
            style={StyleSheet.absoluteFill}
            onPress={() => setChat('closed')}
          />
          <ChatPanel
            mode={ui.chat as 'open' | 'writing'}
            lines={feed.lines}
            profiles={profiles}
            nearby={nearby}
            ctx={ctx}
            top={ins.top + below}
            left={ins.left}
            bottom={ins.bottom}
            closeOnSend={closeOnSend}
            onMode={setChat}
            onSend={text => api.send(new Control.SendChat({ text }))}
            onLink={onLink}
            onProfile={address =>
              emitIntent({ type: 'open_profile', address })
            }
          />
        </>
      )}
      {toasts.current && !covered && (
        <NotificationToast
          key={toasts.current.id}
          item={toasts.current}
          top={ins.top}
          now={Date.now()}
          onOpen={notification =>
            emitIntent({ type: 'open_notification', notification })
          }
          onDismiss={item =>
            api.markNotificationRead(item.id).catch(() => {})
          }
          onDone={toasts.done}
          showMs={toastMs}
          animate={animate}
        />
      )}
      <LinkDialogs
        pending={pending}
        onCancel={() => setPending(null)}
        onConfirm={confirm}
      />
      {ftue.controls && (
        <ControlsOverlay
          elements={ftue.controls}
          insets={ins}
          lockSeconds={ftueTuning().overlayLockSeconds}
          onDismiss={dismissControls}
          animate={animate}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  corner: { position: 'absolute' },
  group: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(HUD_SIZES.groupGap / 2),
    marginBottom: u(HUD_SIZES.listGap / 2),
  },
  gone: { opacity: 0 },
});
