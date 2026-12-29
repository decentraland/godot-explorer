import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  BackHandler,
  Keyboard,
  Linking,
  PixelRatio,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HudCircleButton, Tooltip, space, u } from '@dcl/ui-native';
import { Control } from '../core/native';
import type { Rect } from '../core/native';
import { worldRealm } from '../discover/api';
import { t } from '../i18n';
import {
  Orientation,
  setWorldOrientation,
  useWorldOrientation,
} from '../platform/orientation';
import { getSettingsApi } from '../settings/api';
import { getHudApi } from './activeApi';
import { ChatPanel } from './ChatPanel';
import { CHAT_WIDTH, FocusMode } from './FocusMode';
import { Segment } from './chatModel';
import { isHelpCommand } from './commands';
import { ControlsOverlay } from '../ftue/ControlsOverlay';
import { dismissControls, ftueTuning, useFtue } from '../ftue/store';
import { GESTURE_STEPS } from '../ftue/tutorial';
import { setOrientation } from '../platform/orientation';
import type { HudApi } from './hudApi';
import {
  flipTipSeen,
  markFlipTipSeen,
  emitIntent,
  setChatOpen,
  setUiHidden,
  useMenuOpen,
  useUiHidden,
} from './hudSignals';
import { ChatMode, HudUiState, hudReducer, initialHud } from './hudState';
import {
  HUD_PORTRAIT_BUTTON,
  HUD_SIZES,
  hudInsets,
  hudPortraitInsets,
} from './layout';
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

type FocusChat = Exclude<ChatMode, 'closed'>;

/** A Focus Mode state to open on, for the gallery. */
export type FocusPreview = {
  aspect: number;
  collapsed: boolean;
  chat: FocusChat;
  hint: boolean;
};

const FLIP_TIP_MS = 10_000;
/** The longest the turn waits for the keyboard to hide. */
const FLIP_KEYBOARD_MS = 400;

let cancelPendingTurn: (() => void) | null = null;

/** Turning with the keyboard up leaves the right-hand controls on the margin taken meanwhile, so the
 * turn waits for the keyboard to go down (the draft stays in the chat). A newer turn, or closing the
 * chat, cancels the one still waiting. */
function turnWorld(mode: Orientation) {
  cancelPendingTurn?.();
  if (!Keyboard.isVisible()) {
    setWorldOrientation(mode);
    return;
  }
  const hide = Keyboard.addListener('keyboardDidHide', () => turn());
  const timer = setTimeout(() => turn(), FLIP_KEYBOARD_MS);
  const cancel = () => {
    hide.remove();
    clearTimeout(timer);
    cancelPendingTurn = null;
  };
  const turn = () => {
    cancel();
    setWorldOrientation(mode);
  };
  cancelPendingTurn = cancel;
  Keyboard.dismiss();
}

/** The RN part of the in-world HUD; joystick and gamepad stay native and untouched under it. */
export function Hud({
  api = getHudApi(),
  initialUi = initialHud,
  initialFocus,
  rowLifetimeMs = ROW_LIFETIME_MS,
  welcome = true,
  animate = true,
  covered = false,
  toastMs = TOAST_SHOW_MS,
  orientation,
  draft,
  keyboardHeight,
}: {
  api?: HudApi;
  initialUi?: HudUiState;
  initialFocus?: FocusPreview;
  rowLifetimeMs?: number;
  welcome?: boolean;
  animate?: boolean;
  toastMs?: number;
  /** Under the loading cover: notification toasts wait, as in 1.x. */
  covered?: boolean;
  /** Gallery: the orientation to draw; by default the one the player holds the world in. */
  orientation?: Orientation;
  /** Gallery: the chat's typed text and the keyboard it sits on. */
  draft?: string;
  keyboardHeight?: number;
}) {
  const held = useWorldOrientation();
  const window = useWindowDimensions();
  // The window decides: a refused lock leaves a landscape window, and the engine's controls stay on it.
  const portrait =
    orientation !== undefined
      ? orientation === 'portrait'
      : held === 'portrait' && window.height > window.width;
  const device = useSafeAreaInsets();
  const ins = portrait ? hudPortraitInsets(device) : hudInsets(device);
  const [ui, dispatch] = useReducer(hudReducer, initialUi);
  const menuOpen = useMenuOpen();
  const hiddenByApp = useUiHidden();
  const flowCovers = useWorldCovered();
  const ftue = useFtue();
  const [focus, setFocus] = useState<{ aspect: number } | null>(
    initialFocus ? { aspect: initialFocus.aspect } : null,
  );
  const [focusChat, setFocusChat] = useState<FocusChat>(
    initialFocus?.chat ?? 'open',
  );
  const focused = focus !== null;
  // The welcome line would land under the controls overlay's labels.
  const { feed, profiles, own, say, markRead } = useChatFeed(
    api,
    ui.chat !== 'closed' || focused,
    welcome && ftue.decided && !ftue.controls,
  );
  const rows = useNotificationRows(feed.lines, rowLifetimeMs);
  const toasts = useNotificationToasts(api.notifications);
  const [nearby, setNearby] = useState<ChatProfile[]>([]);
  const [pending, setPending] = useState<Segment | null>(null);
  const [flipTip, setFlipTip] = useState(false);
  const [closeOnSend, setCloseOnSend] = useState(false);
  // Android keeps the keyboard up over a removed focused input, so it goes down while the field is
  // still mounted.
  const writingRef = useRef(false);
  writingRef.current = ui.chat === 'writing';

  useEffect(() => {
    if (menuOpen && writingRef.current) {
      Keyboard.dismiss();
    }
    dispatch({ type: 'menu', open: menuOpen });
    // The menu is drawn for landscape: whoever opens it from the vertical chat turns the world first.
    if (menuOpen) {
      setWorldOrientation('landscape');
    }
  }, [menuOpen]);
  const seenHidden = useRef(hiddenByApp);
  useEffect(() => {
    if (seenHidden.current !== hiddenByApp) {
      seenHidden.current = hiddenByApp;
      if (hiddenByApp && writingRef.current) {
        Keyboard.dismiss();
      }
      dispatch({ type: 'hidden', hidden: hiddenByApp });
    }
  }, [hiddenByApp]);
  useEffect(
    () =>
      api.subscribe(event => {
        if (event.type === 'open_backpack') {
          emitIntent({ type: 'edit_emotes' });
        } else if (event.type === 'focus_mode') {
          setFocus(event.data);
          if (!event.data) {
            Keyboard.dismiss();
            setOrientation('landscape');
          }
        }
      }),
    [api],
  );
  useEffect(() => setChatOpen(ui.chat !== 'closed'), [ui.chat]);

  const exitFocus = useCallback(() => {
    Keyboard.dismiss();
    api.send(new Control.FocusMode({ rect: undefined }));
    setFocus(null);
    setOrientation('landscape');
  }, [api]);
  const sendVideoRect = useCallback(
    (rect: Rect) => api.send(new Control.FocusMode({ rect })),
    [api],
  );
  const wasFocused = useRef(focused);
  useEffect(() => {
    // The HUD chat and its keyboard would stay open under Focus Mode.
    if (focused && !wasFocused.current) {
      Keyboard.dismiss();
      dispatch({ type: 'chat', mode: 'closed' });
      setFocusChat('open');
    }
    wasFocused.current = focused;
  }, [focused]);
  useEffect(() => {
    if (focused && menuOpen) {
      exitFocus();
    }
  }, [focused, menuOpen, exitFocus]);
  useEffect(() => {
    if (!focused) {
      return undefined;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (focusChat === 'writing') {
        Keyboard.dismiss();
        setFocusChat('open');
      } else {
        exitFocus();
      }
      return true;
    });
    return () => sub.remove();
  }, [focused, focusChat, exitFocus]);

  const writing = ui.chat === 'writing' || (focused && focusChat === 'writing');

  // While the flip button is on screen in landscape (chat open), it says what it does for a few
  // seconds, until it has run its full time once.
  const chatShown = ui.chat !== 'closed';
  useEffect(() => {
    if (portrait || !chatShown || flipTipSeen()) {
      return undefined;
    }
    setFlipTip(true);
    const timer = setTimeout(() => {
      markFlipTipSeen();
      setFlipTip(false);
    }, FLIP_TIP_MS);
    return () => {
      clearTimeout(timer);
      setFlipTip(false);
    };
  }, [portrait, chatShown]);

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
    if (!writing) {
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
  }, [api, writing]);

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

  // The vertical chat is always open: closing it turns the world back to landscape.
  const setChat = useCallback(
    (mode: HudUiState['chat']) => {
      if (mode === 'closed') {
        // The held intent, not the window: the window turns a moment after the lock is asked.
        if (held === 'portrait') {
          turnWorld('landscape');
        } else {
          cancelPendingTurn?.();
          if (writingRef.current) {
            Keyboard.dismiss();
          }
        }
      }
      dispatch({ type: 'chat', mode });
      if (mode !== 'closed') {
        markRead();
      }
    },
    [markRead, held],
  );

  const onProfile = (address: string) =>
    emitIntent({ type: 'open_profile', address });

  const onLink = (segment: Segment) => {
    if (segment.kind === 'mention') {
      // The profile is drawn for landscape; the vertical chat leaves the mention as text.
      if (portrait) {
        return;
      }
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
  if (focus) {
    return (
      <>
        <FocusMode
          aspect={focus.aspect}
          hint={initialFocus?.hint ?? true}
          initialCollapsed={initialFocus?.collapsed}
          onExit={exitFocus}
          onCollapse={() => setFocusChat('open')}
          onVideoRect={sendVideoRect}
          chat={
            <ChatPanel
              docked
              insets={ins}
              draft={draft}
              keyboardHeight={keyboardHeight}
              portrait={window.height > window.width}
              fieldBox={{
                left: ins.left - (window.width - device.right - CHAT_WIDTH),
                right: Math.max(0, ins.right - device.right),
              }}
              mode={focusChat}
              lines={feed.lines}
              profiles={profiles}
              nearby={nearby}
              ctx={ctx}
              onMode={mode =>
                setFocusChat(mode === 'writing' ? 'writing' : 'open')
              }
              onSend={text =>
                isHelpCommand(text)
                  ? say('help')
                  : api.send(new Control.SendChat({ text }))
              }
              onLink={onLink}
              onProfile={onProfile}
            />
          }
        />
        <LinkDialogs
          pending={pending}
          onCancel={() => setPending(null)}
          onConfirm={confirm}
        />
      </>
    );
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

  const chatOpen = ui.chat !== 'closed';
  // The typing chat starts at the top of the screen, over where the buttons sit; the vertical one
  // keeps them above it.
  const typing = ui.chat === 'writing' && !portrait;
  const buttonSize = portrait ? HUD_PORTRAIT_BUTTON / 2 : HUD_SIZES.chat / 2;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {chatOpen && (
        <Pressable
          accessibilityLabel={t('CHAT_CLOSE')}
          style={StyleSheet.absoluteFill}
          onPress={() => setChat('closed')}
        />
      )}
      <View
        style={[
          styles.corner,
          { top: portrait ? ins.top + space['30'] : ins.top, left: ins.left },
        ]}
        pointerEvents="box-none"
      >
        <View
          style={[styles.bar, (gesture || typing) && styles.gone]}
          pointerEvents={gesture || typing ? 'none' : 'box-none'}
        >
          <View style={[styles.group, portrait && styles.groupBig]}>
            {!portrait && (
              <MenuButton
                face={own?.face}
                onPress={() => emitIntent({ type: 'open_menu' })}
              />
            )}
            <HudCircleButton
              icon="chat"
              activeIcon="chatFilled"
              label={t('HUD_CHAT')}
              size={buttonSize}
              active={chatOpen}
              badge={feed.unread > 0}
              onPress={() => setChat(chatOpen ? 'closed' : 'open')}
            />
          </View>
          {chatOpen && (
            <View style={portrait ? styles.flipBig : styles.flip}>
              <HudCircleButton
                icon="rotate"
                label={t(portrait ? 'HUD_FLIP_LANDSCAPE' : 'HUD_FLIP_PORTRAIT')}
                size={buttonSize}
                onPress={() => turnWorld(portrait ? 'landscape' : 'portrait')}
              />
            </View>
          )}
          {flipTip && !portrait && (
            <Tooltip
              arrow="left"
              size="small"
              text={t('HUD_FLIP_PORTRAIT')}
              style={styles.tip}
            />
          )}
        </View>
        {!chatOpen && (
          <NotificationList rows={rows} profiles={profiles} ctx={ctx} />
        )}
      </View>
      {chatOpen && (
        <ChatPanel
          mode={ui.chat as 'open' | 'writing'}
          lines={feed.lines}
          profiles={profiles}
          nearby={nearby}
          ctx={ctx}
          insets={ins}
          draft={draft}
          keyboardHeight={keyboardHeight}
          portrait={portrait}
          closeOnSend={closeOnSend}
          onMode={setChat}
          onSend={text =>
            isHelpCommand(text)
              ? say('help')
              : api.send(new Control.SendChat({ text }))
          }
          onLink={onLink}
          onProfile={onProfile}
        />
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
          onDismiss={item => api.markNotificationRead(item.id).catch(() => {})}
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
      {ftue.controls && !portrait && (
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
  bar: { flexDirection: 'row', alignItems: 'center', marginBottom: space.xs },
  group: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: u(HUD_SIZES.groupGap / 2),
  },
  groupBig: { gap: space['40'] },
  flip: { marginLeft: space.xl },
  flipBig: { marginLeft: space['40'] },
  gone: { opacity: 0 },
  tip: { marginLeft: space.lg, alignSelf: 'center' },
});
