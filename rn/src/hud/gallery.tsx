import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CHAT_STRIP_WIDTH, u } from '@dcl/ui-native';
import { Insets, registerPreview } from '../gallery/registry';
import { GodotPlaceholder } from '../godot/GodotPlaceholder';
import { LoadingCover, CoverPlace } from '../world/LoadingCover';
import type { MenuNotification } from '../menu/types';
import { LoadingPhase, TIPS } from '../world/loadingModel';
import type { Tip } from '../world/loadingModel';
import { CHAT_WIDTH } from './FocusMode';
import { FocusPreview, Hud } from './Hud';
import { HudApi, coreHudApi } from './hudApi';
import { HudUiState, initialHud } from './hudState';
import type { ChatLine, ChatProfile } from './types';

const noop = () => {};

const CLARA: ChatProfile = {
  address: '0xc1a',
  name: 'Clara',
  tag: '#1l0u',
  claimed: false,
  color: '#FF7439',
  own: false,
};
const ME: ChatProfile = {
  ...CLARA,
  address: '0xme',
  color: '#FF4BED',
  own: true,
};
const SALLY: ChatProfile = {
  ...CLARA,
  address: '0x5a1',
  name: 'Sally',
  tag: '',
  claimed: true,
  color: '#34CE76',
};

const line = (id: number, address: string, message: string): ChatLine => ({
  id: `p${id}`,
  address,
  message,
  timestamp: id,
});

const FIVE_LINES: ChatLine[] = [
  ...[1, 2, 3, 4].map(n => line(n, CLARA.address, 'Teleported')),
  line(
    5,
    ME.address,
    'Teleported sdk sjflk s vnsd vnds vnkv xcv dxx . dcsdcc sd nmlk',
  ),
];

/** A frozen engine: replays `lines` once and answers profile lookups from `known`. */
function staticApi(
  lines: ChatLine[],
  known: ChatProfile[],
  nearby = known.filter(p => !p.own),
): HudApi {
  return {
    ...coreHudApi,
    subscribe(listener) {
      lines.forEach(l =>
        listener({
          type: 'chat',
          data: {
            address: l.address,
            message: l.message,
            timestamp: l.timestamp,
          },
        }),
      );
      listener({ type: 'unread_chat', data: { count: 0 } });
      return noop;
    },
    send: noop,
    enterWorld: noop,
    resolveProfile: async address =>
      known.find(p => p.address === address) ?? CLARA,
    ownProfile: async () => known.find(p => p.own) ?? ME,
    nearby: async () => nearby,
  };
}

/** The frames' sample place (their title breaks the line by hand), with mock art for its picture. */
const PLACE: CoverPlace = {
  title: 'Genesis\nPlaza',
  creator: 'Decentraland Foundation',
  image: 'mock:0',
};
const ONE_LINE: CoverPlace = { ...PLACE, title: 'Genesis Plaza' };
const PROGRESS = { loaded: 0, total: 0, mbps: 0.1, percent: 10 };

const tipOf = (id: string): Tip => TIPS.find(tip => tip.id === id) as Tip;

function cover(
  title: string,
  tip: Tip,
  phase: LoadingPhase = 'loading',
  place: CoverPlace | null = PLACE,
) {
  return {
    title,
    orientation: 'landscape' as const,
    render: () => (
      <LoadingCover
        place={place ?? undefined}
        phase={phase}
        progress={
          phase === 'loading'
            ? PROGRESS
            : { loaded: 412, total: 584, mbps: 3.2, percent: 71 }
        }
        tip={tip}
        onClose={noop}
        onReload={noop}
        onStartAnyway={noop}
      />
    ),
  };
}

registerPreview(
  'loading__loading-tip01__13-11729',
  cover('Loading-Tip01: emotes', tipOf('emotes')),
);
registerPreview(
  'loading__loading-tip02__267-4059',
  cover('Loading-Tip02: friends', tipOf('friends')),
);
registerPreview(
  'loading__loading-tip03__267-4101',
  cover('Loading-Tip03: chat', tipOf('chat'), 'loading', ONE_LINE),
);
registerPreview(
  'extra/loading-title1line__291-401',
  cover('Loading-Title1Line 291:401', tipOf('chat'), 'loading', ONE_LINE),
);
registerPreview(
  'extra/loading-title2line__291-444',
  cover('Loading-Title2Line 291:444', tipOf('chat'), 'loading', PLACE),
);
registerPreview(
  'extra/loading-predata',
  cover('Loading: before place data', tipOf('emotes'), 'loading', null),
);
registerPreview(
  'extra/loading-slow',
  cover('Loading: slow modal', tipOf('friends'), 'slow'),
);
registerPreview(
  'extra/loading-failed',
  cover('Loading: failed', tipOf('chat'), 'failed'),
);

function World({ children }: { children: ReactNode }) {
  return (
    <View style={styles.fill}>
      <GodotPlaceholder label="World (Godot)" style={StyleSheet.absoluteFill} />
      {children}
    </View>
  );
}

function hudPreview(
  title: string,
  lines: ChatLine[] = FIVE_LINES,
  opts: {
    ui?: HudUiState;
    notes?: string;
    /** What the toast's first poll finds. */
    toast?: Omit<MenuNotification, 'timestamp'>;
    known?: ChatProfile[];
    nearby?: ChatProfile[];
    draft?: string;
    keyboardHeight?: number;
    portrait?: boolean;
  } = {},
) {
  const { toast } = opts;
  const api = staticApi(lines, opts.known ?? [CLARA, ME, SALLY], opts.nearby);
  return {
    title,
    orientation: opts.portrait ? ('portrait' as const) : ('landscape' as const),
    settleMs: 1500,
    notes: opts.notes ?? 'RN layer only: joystick and gamepad are native Godot',
    render: () => (
      <World>
        <Hud
          api={
            toast
              ? {
                  ...api,
                  notifications: async () => ({
                    status: 'ok',
                    items: [{ ...toast, timestamp: Date.now() }],
                  }),
                }
              : api
          }
          initialUi={opts.ui}
          rowLifetimeMs={Infinity}
          toastMs={Infinity}
          welcome={false}
          animate={false}
          orientation={opts.portrait ? 'portrait' : undefined}
          draft={opts.draft}
          keyboardHeight={opts.keyboardHeight}
        />
      </World>
    ),
  };
}

registerPreview('hud__hud__609-7021', hudPreview('HUD'));
registerPreview(
  'hud__hud-4-side-buttons__706-6623',
  hudPreview('HUD (+4 side buttons)'),
);
registerPreview(
  'hud__joystick-movement__706-6537',
  hudPreview('Joystick movement', []),
);
registerPreview(
  'hud__hud-3-secondaries__706-6149',
  hudPreview('HUD 3 secondaries', []),
);
registerPreview(
  'hud__hud-2-secondaries__706-6231',
  hudPreview('HUD 2 secondaries'),
);
registerPreview('hud__hud-defaults__1111-12496', hudPreview('HUD defaults'));
registerPreview(
  'hud__hud-1-secondary__706-6304',
  hudPreview('HUD 1 secondary'),
);
registerPreview(
  'hud__hud-no-secondary__706-6373',
  hudPreview('HUD no secondary'),
);
registerPreview(
  'hud__hideui__706-1414',
  hudPreview('Hide UI', FIVE_LINES, { ui: { ...initialHud, hidden: true } }),
);
registerPreview('menu__hud__367-4161', hudPreview('HUD with chat'));
// The chat file (DCL-RL-ChatPortrait `a2U7k7484MNHxGvsPUV6XQ`, page HiFi - New): its sample names and
// texts, with "You" as the player so the mention row mentions them.
const NAME_PLAYER: ChatProfile = {
  address: '0xa11',
  name: 'NamePlayer',
  tag: '',
  claimed: true,
  color: '#A0ABFF',
  own: false,
};
const YOU: ChatProfile = {
  address: '0xb0b',
  name: 'You',
  tag: '#edea',
  claimed: false,
  color: '#34FEE6',
  own: true,
};
const PLAYER_NAME: ChatProfile = {
  ...YOU,
  address: '0xc0c',
  name: 'PlayerName',
  own: false,
};
const CHAT_PEOPLE = [NAME_PLAYER, YOU, PLAYER_NAME];
const HEY =
  'Hey! Is anyone heading to the Genesis Plaza event tonight? Meet me by the fountain.';
const OPEN_LINES: ChatLine[] = [
  line(1, NAME_PLAYER.address, HEY),
  line(2, NAME_PLAYER.address, 'Hey! Is anyone heading'),
  line(3, YOU.address, HEY),
  line(
    4,
    PLAYER_NAME.address,
    '@You Hey! Is anyone heading to the Genesis Plaza event tonight?',
  ),
];
const TYPING_LINES: ChatLine[] = [
  line(1, NAME_PLAYER.address, 'Teleported sdk sjflk s vnsd vnds vnkv '),
  line(
    2,
    NAME_PLAYER.address,
    'Teleported sdk sjflk s vnsd vnds vnkv sxaxadc as dneoif snfoa',
  ),
  line(
    3,
    YOU.address,
    'Teleported sdk sjflk s vnsd vnds vnkv xcv dxx . dcsdcc sd nmlk',
  ),
  line(
    4,
    PLAYER_NAME.address,
    '@You Teleported sdk sjflk s vnsd vnds vnkv xcv dxx . dcsdcc sd',
  ),
];
/** The frames' keyboard: 405 px from 5 px above the bottom, under an input 8 px above it. */
const KEYBOARD = u(205);
const open = { ...initialHud, chat: 'open' as const };
const writing = { ...initialHud, chat: 'writing' as const };

registerPreview(
  'extra/chat-welcome__472-1740',
  hudPreview(
    'Chat: welcome message (472:1740)',
    [line(1, 'system', '[info]Type /help for available commands.[/info]')],
    { known: CHAT_PEOPLE },
  ),
);
registerPreview(
  'menu__notifications-ingame__1787-11432',
  hudPreview('Notifications-InGame', [], {
    notes:
      'The toast from a just-arrived notification; joystick and gamepad are native Godot',
    toast: {
      id: 'toast',
      type: 'friendship_accepted',
      read: false,
      subject: 'PlayerName',
      image: '',
    },
  }),
);
registerPreview(
  'extra/chat-close__543-3372',
  hudPreview(
    'Chat: closed (543:3372)',
    [
      line(1, NAME_PLAYER.address, HEY),
      line(2, YOU.address, HEY),
      line(
        3,
        PLAYER_NAME.address,
        '@You Hey! Is anyone heading to the Genesis Plaza event tonight?',
      ),
    ],
    { known: CHAT_PEOPLE },
  ),
);
registerPreview(
  'extra/chat-system-messages__543-3457',
  hudPreview(
    'Chat: system messages (543:3457)',
    [
      line(1, 'system', '[info][/info]'),
      line(2, 'system', '[error]Unknown command. Type /help[/error]'),
      line(3, 'system', '[success]You have been teleported.[/success]'),
    ],
    { known: CHAT_PEOPLE },
  ),
);
registerPreview(
  'extra/chat-open__479-4288',
  hudPreview('Chat: open (479:4288)', OPEN_LINES, {
    ui: open,
    known: CHAT_PEOPLE,
  }),
);
registerPreview(
  'extra/chat-help-command-list__549-1002',
  hudPreview(
    'Chat: /help reply (549:1002)',
    [...OPEN_LINES, line(5, 'system', '[help][/help]')],
    { ui: open, known: CHAT_PEOPLE },
  ),
);
registerPreview(
  'extra/chat-writing__479-4792',
  hudPreview('Chat: typing (479:4792)', TYPING_LINES, {
    ui: writing,
    known: CHAT_PEOPLE,
    draft: 'Writing a message',
    keyboardHeight: KEYBOARD,
  }),
);
registerPreview(
  'extra/chat-writing-mention__480-5082',
  hudPreview('Chat: typing a mention (480:5082)', TYPING_LINES, {
    ui: writing,
    known: CHAT_PEOPLE,
    nearby: [
      PLAYER_NAME,
      { ...PLAYER_NAME, address: '0xc1c', tag: '#1a2b' },
      { ...PLAYER_NAME, address: '0xc2c', tag: '#77fc' },
    ],
    draft: '@play',
    keyboardHeight: KEYBOARD,
  }),
);
registerPreview(
  'extra/chat-writing-command__539-658',
  hudPreview('Chat: typing a command (539:658)', TYPING_LINES, {
    ui: writing,
    known: CHAT_PEOPLE,
    draft: '/',
    keyboardHeight: KEYBOARD,
  }),
);
registerPreview(
  'extra/chat-writing-help__549-950',
  hudPreview('Chat: typing /help (549:950)', TYPING_LINES, {
    ui: writing,
    known: CHAT_PEOPLE,
    draft: '/help',
    keyboardHeight: KEYBOARD,
  }),
);

/** The vertical chat frames: 720x1600 with the keyboard 682 px tall. */
const KEYBOARD_VERTICAL = u(341);
const vertical = { known: CHAT_PEOPLE, portrait: true };
const typingVertical = {
  ...vertical,
  ui: writing,
  keyboardHeight: KEYBOARD_VERTICAL,
};
const VERTICAL_LINES: ChatLine[] = [
  line(1, NAME_PLAYER.address, HEY),
  line(2, YOU.address, HEY),
  line(3, NAME_PLAYER.address, HEY),
  line(
    4,
    PLAYER_NAME.address,
    '@You Hey! Is anyone heading to the Genesis Plaza event tonight? Meet me by the fountain.',
  ),
];
const NEARBY = [
  PLAYER_NAME,
  { ...PLAYER_NAME, address: '0xc1c' },
  { ...PLAYER_NAME, address: '0xc2c' },
];

registerPreview(
  'extra/chat-vertical-open__491-5490',
  hudPreview('Chat vertical: open (491:5490)', VERTICAL_LINES, {
    ...vertical,
    ui: open,
  }),
);
registerPreview(
  'extra/chat-vertical-writing__491-6672',
  hudPreview('Chat vertical: typing (491:6672)', VERTICAL_LINES, {
    ...typingVertical,
    draft: 'Writing a message',
  }),
);
registerPreview(
  'extra/chat-vertical-help-list__561-3015',
  hudPreview(
    'Chat vertical: /help reply (561:3015)',
    [...VERTICAL_LINES, line(5, 'system', '[help][/help]')],
    { ...vertical, ui: open },
  ),
);
registerPreview(
  'extra/chat-vertical-writing-help__561-3120',
  hudPreview('Chat vertical: typing /help (561:3120)', VERTICAL_LINES, {
    ...typingVertical,
    draft: '/help',
  }),
);
registerPreview(
  'extra/chat-vertical-writing-mention__492-6825',
  hudPreview('Chat vertical: typing a mention (492:6825)', VERTICAL_LINES, {
    ...typingVertical,
    nearby: NEARBY,
    draft: '@play',
  }),
);
registerPreview(
  'extra/chat-vertical-writing-commands__543-3082',
  hudPreview('Chat vertical: typing a command (543:3082)', VERTICAL_LINES, {
    ...typingVertical,
    draft: '/',
  }),
);

/** The messages of the Focus Mode frames: the chat file's. */
const FOCUS_LINES = OPEN_LINES;
const FOCUS_PORTRAIT_LINES: ChatLine[] = [
  line(1, NAME_PLAYER.address, HEY),
  line(2, YOU.address, HEY),
  line(3, NAME_PLAYER.address, HEY),
  OPEN_LINES[3],
];

/** The frames' video panels: 720 x 434 px in portrait, and in landscape the whole area beside the
 * chat (1150 x 720) or beside its strip (1516 x 720): the stream fills them, so no side bars. */
const FRAME_VIDEO_ASPECT = {
  portrait: 720 / 434,
  landscape: 1150 / 720,
  landscapeCollapsed: 1516 / 720,
};
/** The writing frames: the typed sample. */
const FRAME_DRAFT = 'Write a message';
/** A 16:9 stream is narrower than the video area once the chat is folded: side bars. */
const FOCUS_FITTED_ASPECT = 16 / 9;

/** The engine's fit of the stream in the video area: contained and centred over black. */
function FittedVideo({
  aspect,
  collapsed,
}: {
  aspect: number;
  collapsed: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const holeWidth =
    width - (collapsed ? CHAT_STRIP_WIDTH : CHAT_WIDTH) - insets.right;
  const videoWidth = Math.min(holeWidth, height * aspect);
  const videoHeight = Math.min(height, holeWidth / aspect);
  return (
    <View style={[StyleSheet.absoluteFill, styles.backdrop]}>
      <View style={[styles.hole, { width: holeWidth }]}>
        <GodotPlaceholder
          label="Focused video (Godot)"
          style={{ width: videoWidth, height: videoHeight }}
        />
      </View>
    </View>
  );
}

function focusPreview(
  title: string,
  node: string,
  orientation: 'landscape' | 'portrait',
  focus: Partial<FocusPreview> = {},
  insets?: Insets,
  fitted = false,
  draft = FRAME_DRAFT,
) {
  return {
    title,
    orientation,
    insets,
    settleMs: 1500,
    notes: `Figma Focus-Mode---Strems ${node}. The video is the engine's, drawn where RN leaves room.`,
    render: () => (
      <View style={styles.fill}>
        {fitted ? (
          <FittedVideo
            aspect={FOCUS_FITTED_ASPECT}
            collapsed={focus.collapsed === true}
          />
        ) : (
          <GodotPlaceholder
            label="Focused video (Godot)"
            style={StyleSheet.absoluteFill}
          />
        )}
        <Hud
          api={staticApi(
            orientation === 'portrait' ? FOCUS_PORTRAIT_LINES : FOCUS_LINES,
            CHAT_PEOPLE,
          )}
          initialFocus={{
            aspect: fitted
              ? FOCUS_FITTED_ASPECT
              : orientation === 'portrait'
              ? FRAME_VIDEO_ASPECT.portrait
              : focus.collapsed
              ? FRAME_VIDEO_ASPECT.landscapeCollapsed
              : FRAME_VIDEO_ASPECT.landscape,
            collapsed: false,
            chat: 'open',
            hint: false,
            ...focus,
          }}
          rowLifetimeMs={Infinity}
          welcome={false}
          animate={false}
          draft={focus.chat === 'writing' ? draft : undefined}
          keyboardHeight={
            focus.chat === 'writing'
              ? orientation === 'portrait'
                ? KEYBOARD_VERTICAL
                : KEYBOARD
              : undefined
          }
        />
      </View>
    ),
  };
}

registerPreview(
  'extra/focus-mode__landscape-hint__99-1140',
  focusPreview('Focus Mode: exit hint', '99:1140', 'landscape', {
    hint: true,
  }),
);
registerPreview(
  'extra/focus-mode__landscape__102-1975',
  focusPreview('Focus Mode', '102:1975', 'landscape'),
);
registerPreview(
  'extra/focus-mode__landscape-writing__102-2071',
  focusPreview('Focus Mode: writing', '102:2071', 'landscape', {
    chat: 'writing',
  }),
);
registerPreview(
  'extra/focus-mode__landscape-collapsed__102-2164',
  focusPreview('Focus Mode: chat collapsed', '102:2164', 'landscape', {
    collapsed: true,
  }),
);
// The portrait frames have no safe-area insets (the notch is a reference drawing).
const FRAME_INSETS = { top: 0, left: 0, right: 0, bottom: 0 };
registerPreview(
  'extra/focus-mode__portrait__102-2250',
  focusPreview(
    'Focus Mode: portrait',
    '102:2250',
    'portrait',
    {},
    FRAME_INSETS,
  ),
);
registerPreview(
  'extra/focus-mode__portrait-writing__102-2522',
  focusPreview(
    'Focus Mode: portrait writing',
    '102:2522',
    'portrait',
    { chat: 'writing' },
    FRAME_INSETS,
  ),
);
registerPreview(
  'extra/focus-mode__portrait-collapsed__102-2614',
  focusPreview(
    'Focus Mode: portrait, chat collapsed',
    '102:2614',
    'portrait',
    { collapsed: true },
    FRAME_INSETS,
  ),
);

// An iPhone with a notch and the home indicator, in dp.
const NOTCH_LANDSCAPE = { top: 0, left: 59, right: 59, bottom: 21 };
const NOTCH_PORTRAIT = { top: 59, left: 0, right: 0, bottom: 34 };
registerPreview(
  'extra/focus-mode-notch__landscape-hint',
  focusPreview(
    'Focus Mode: notch, exit hint',
    '99:1140',
    'landscape',
    { hint: true },
    NOTCH_LANDSCAPE,
  ),
);
registerPreview(
  'extra/focus-mode-notch__landscape-collapsed',
  focusPreview(
    'Focus Mode: notch, chat collapsed',
    '102:2164',
    'landscape',
    { collapsed: true },
    NOTCH_LANDSCAPE,
  ),
);
registerPreview(
  'extra/focus-mode-notch__portrait-hint',
  focusPreview(
    'Focus Mode: notch, portrait',
    '102:2250',
    'portrait',
    { hint: true },
    NOTCH_PORTRAIT,
  ),
);

registerPreview(
  'extra/focus-mode-keyboard__landscape-suggestions',
  focusPreview(
    'Focus Mode: typing / with the keyboard up',
    '102:2071',
    'landscape',
    { chat: 'writing' },
    undefined,
    false,
    '/',
  ),
);
registerPreview(
  'extra/focus-mode-notch__portrait-writing',
  focusPreview(
    'Focus Mode: notch, portrait writing',
    '102:2522',
    'portrait',
    { chat: 'writing' },
    NOTCH_PORTRAIT,
  ),
);

registerPreview(
  'extra/focus-mode__landscape-side-bars',
  focusPreview(
    'Focus Mode: stream with side bars',
    '102:2164',
    'landscape',
    { collapsed: true },
    undefined,
    true,
  ),
);

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hole: { alignItems: 'center' },
  backdrop: { backgroundColor: 'black', justifyContent: 'center' },
});
