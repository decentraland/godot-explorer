import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CHAT_STRIP_WIDTH } from '@dcl/ui-native';
import { Insets, registerPreview } from '../gallery/registry';
import { GodotPlaceholder } from '../godot/GodotPlaceholder';
import { LoadingCover, CoverPlace } from '../world/LoadingCover';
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
function staticApi(lines: ChatLine[], known: ChatProfile[]): HudApi {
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
    ownProfile: async () => ME,
    nearby: async () => known.filter(p => !p.own),
  };
}

const PLACE: CoverPlace = {
  title: 'Genesis Plaza',
  creator: 'Decentraland Foundation',
};
const PROGRESS = { loaded: 0, total: 0, mbps: 0.1, percent: 10 };

const tipOf = (id: string): Tip => TIPS.find(tip => tip.id === id) as Tip;

function cover(
  title: string,
  tip: Tip,
  phase: LoadingPhase = 'loading',
  place: CoverPlace | undefined = PLACE,
) {
  return {
    title,
    orientation: 'landscape' as const,
    render: () => (
      <LoadingCover
        place={place}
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
  'loading__loading-1__13-11729',
  cover('Loading 1', { id: 'generic', icon: 'bulb', key: 'TIP_EMOTES' }),
);
registerPreview(
  'loading__loading-2-tip-emotes__175-530',
  cover('Loading 2: emotes', tipOf('emotes')),
);
registerPreview(
  'loading__loading-3-tip-friends__178-21086',
  cover('Loading 3: friends', tipOf('friends')),
);
registerPreview(
  'loading__loading-4-tip-chat__178-21128',
  cover('Loading 4: chat', tipOf('chat')),
);
registerPreview(
  'extra/loading-predata',
  cover('Loading: before place data', tipOf('explore'), 'loading', undefined),
);
registerPreview(
  'extra/loading-slow',
  cover('Loading: slow modal', tipOf('creator'), 'slow'),
);
registerPreview(
  'extra/loading-failed',
  cover('Loading: failed', tipOf('explore'), 'failed'),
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
  } = {},
) {
  return {
    title,
    orientation: 'landscape' as const,
    settleMs: 1500,
    notes: opts.notes ?? 'RN layer only: joystick and gamepad are native Godot',
    render: () => (
      <World>
        <Hud
          api={staticApi(lines, [CLARA, ME, SALLY])}
          initialUi={opts.ui}
          rowLifetimeMs={Infinity}
          welcome={false}
          animate={false}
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
registerPreview(
  'extra/hud-chat-open',
  hudPreview('Chat open', FIVE_LINES, { ui: { ...initialHud, chat: 'open' } }),
);
registerPreview(
  'extra/hud-chat-writing',
  hudPreview('Chat writing', FIVE_LINES, {
    ui: { ...initialHud, chat: 'writing' },
  }),
);

const NAME_PLAYER: ChatProfile = {
  ...SALLY,
  address: '0x9e1',
  name: 'NamePlayer',
};
const PLAYER_NAME: ChatProfile = {
  ...CLARA,
  address: '0xed1',
  name: 'PlayerName',
  tag: '#edea',
};
const FIGMA_MESSAGE =
  'Hey! Is anyone heading to the Genesis Plaza event tonight? Meet me by the fountain.';
/** The messages of the Focus Mode frames. */
const FOCUS_LINES: ChatLine[] = [
  line(1, NAME_PLAYER.address, FIGMA_MESSAGE),
  line(2, NAME_PLAYER.address, 'Hey! Is anyone heading'),
  line(3, ME.address, FIGMA_MESSAGE),
  line(
    4,
    PLAYER_NAME.address,
    '@PlayerName Hey! Is anyone heading to the Genesis Plaza event tonight?',
  ),
];

/** The frames' video panels: 720 x 434 px in portrait, and in landscape the whole area beside the
 * chat (1150 x 720) or beside its strip (1516 x 720): the stream fills them, so no side bars. */
const FRAME_VIDEO_ASPECT = {
  portrait: 720 / 434,
  landscape: 1150 / 720,
  landscapeCollapsed: 1516 / 720,
};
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
          api={staticApi(FOCUS_LINES, [NAME_PLAYER, ME, PLAYER_NAME])}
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
