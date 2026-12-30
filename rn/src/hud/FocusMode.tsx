import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentRef, ReactNode } from 'react';
import {
  Keyboard,
  PixelRatio,
  StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChatHeader,
  color,
  colors,
  HudCircleButton,
  space,
  Tooltip,
  u,
} from '@dcl/ui-native';
import type { ChatHeaderType } from '@dcl/ui-native';
import type { Rect } from '../core/native';
import { t } from '../i18n';
import { setOrientation } from '../platform/orientation';

/** The exit hint shows this long after Focus Mode opens (the Figma note on the landscape frames). */
export const HINT_MS = 5000;
/** The exit glyph sits 1 px low in the landscape frames and 3 px high in the portrait ones
 * (their glyph boxes, 102:1975 and 102:2250); the rotate glyph is centred in both. */
const EXIT_GLYPH = { landscape: u(0.5), portrait: -u(1.5) } as const;
/** Button/HUD: 66 px over the landscape video, 88 px in the portrait header. */
const BUTTON = { landscape: 33, portrait: 44 } as const;
/** The chat column beside the landscape video: 450 of 1600 px. */
export const CHAT_WIDTH = u(225);
/** Portrait header: 24 px padding and the 68 px notch above the buttons. */
const STATUS_RESERVE = u(46);
/** Portrait: 42 px between the header and the video (no Figma variable). */
const VIDEO_GAP = u(21);
/** What the landscape control row keeps for itself: the two buttons and the gap between them. */
const MIN_CONTROLS = 2 * u(BUTTON.landscape) + space.md;

/** The side bars the engine leaves when it fits a stream of this `aspect` in a hole (contain,
 * centred): the stream is never cropped, so a narrow one leaves black on both sides. */
export function pillarWidth(
  hole: { width: number; height: number },
  aspect: number,
) {
  return Math.max(0, (hole.width - hole.height * aspect) / 2);
}

/** Focus Mode (Figma Focus-Mode---Strems 99:624): the video the player tapped, with the Nearby chat
 * beside it (landscape) or under it (portrait). The engine draws the video in the space this view
 * leaves open, reported through `onVideoRect` in physical pixels; `chat` is the docked chat panel. */
export function FocusMode({
  aspect,
  chat,
  typing,
  onExit,
  onVideoRect,
  onCollapse,
  initialCollapsed = false,
  hint = true,
}: {
  /** The stream's width over height. */
  aspect: number;
  chat: ReactNode;
  /** Landscape: the typing field and its suggestions, drawn across the window above the chat column. */
  typing?: ReactNode;
  onExit: () => void;
  onVideoRect: (rect: Rect) => void;
  /** The chat folds away: whatever was being typed is dropped with the keyboard. */
  onCollapse: () => void;
  initialCollapsed?: boolean;
  /** Shows the exit hint for `HINT_MS`. */
  hint?: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const portrait = height > width;
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [hinting, setHinting] = useState(hint);
  const hole = useRef<ComponentRef<typeof View>>(null);
  const [area, setArea] = useState({ width: 0, height: 0 });

  useEffect(() => {
    if (!hint) {
      return undefined;
    }
    const timer = setTimeout(() => setHinting(false), HINT_MS);
    return () => clearTimeout(timer);
  }, [hint]);

  const report = useCallback(() => {
    hole.current?.measureInWindow((x, y, w, h) => {
      if (w <= 0 || h <= 0) {
        return;
      }
      const scale = PixelRatio.get();
      onVideoRect({
        x: Math.round(x * scale),
        y: Math.round(y * scale),
        width: Math.round(w * scale),
        height: Math.round(h * scale),
      });
    });
  }, [onVideoRect]);

  const size = portrait ? BUTTON.portrait : BUTTON.landscape;
  const exit = (
    <View style={styles.exit}>
      <HudCircleButton
        icon="focusExit"
        label={t('FOCUS_MODE_EXIT')}
        size={size}
        glyphOffset={portrait ? EXIT_GLYPH.portrait : EXIT_GLYPH.landscape}
        onPress={onExit}
      />
      {hinting && (
        <Tooltip
          text={t('FOCUS_MODE_EXIT')}
          arrow="left"
          size="small"
          style={styles.hint}
        />
      )}
    </View>
  );
  const rotate = (
    <HudCircleButton
      icon="rotate"
      label={t('FOCUS_MODE_ROTATE')}
      size={size}
      onPress={() => setOrientation(portrait ? 'landscape' : 'portrait')}
    />
  );
  const header = (type: ChatHeaderType) => (
    <ChatHeader
      title={t('CHAT_HEADER_NEARBY')}
      type={type}
      actionLabel={t(
        collapsed ? 'FOCUS_MODE_SHOW_CHAT' : 'FOCUS_MODE_HIDE_CHAT',
      )}
      onAction={() => {
        if (!collapsed) {
          Keyboard.dismiss();
          onCollapse();
        }
        setCollapsed(!collapsed);
      }}
    />
  );
  const video = (style: StyleProp<ViewStyle>) => (
    <View ref={hole} style={style} onLayout={report} testID="focus-video" />
  );

  if (!portrait) {
    // A narrow stream must not squeeze the buttons off their row: the bars give way first.
    const pillar = Math.min(
      pillarWidth(area, aspect),
      Math.max(0, (area.width - 2 * space['64'] - MIN_CONTROLS) / 2),
    );
    return (
      <View style={styles.landscape}>
        <View
          style={styles.videoArea}
          onLayout={e => setArea(e.nativeEvent.layout)}
        >
          {video(StyleSheet.absoluteFill)}
          <View
            style={[
              styles.controls,
              {
                paddingLeft: space['64'] + Math.max(insets.left, pillar),
                paddingRight: space['64'] + pillar,
              },
            ]}
            pointerEvents="box-none"
          >
            {exit}
            {rotate}
          </View>
        </View>
        <View style={[styles.column, { paddingRight: insets.right }]}>
          {header(collapsed ? 'focusLandscapeCollapsed' : 'focusLandscape')}
          {!collapsed && (
            <View style={[styles.chat, { width: CHAT_WIDTH }]}>{chat}</View>
          )}
        </View>
        {typing}
      </View>
    );
  }

  const top = Math.max(insets.top, STATUS_RESERVE) + space['30'];
  const headerHeight = top + u(BUTTON.portrait);
  // A vertical stream would leave the chat no room: it gets half of what is under the header.
  const videoHeight = Math.min(
    width / aspect,
    (height - headerHeight - VIDEO_GAP) / 2,
  );
  // Collapsed, the video sits in the middle of the screen, never under the header.
  const gap = collapsed
    ? Math.max(VIDEO_GAP, (height - videoHeight) / 2 - headerHeight)
    : VIDEO_GAP;
  return (
    <View style={styles.portrait}>
      <View
        style={[
          styles.portraitHeader,
          {
            paddingTop: top,
            paddingLeft: space.lg + insets.left,
            paddingRight: space.lg + insets.right,
          },
        ]}
      >
        {exit}
        {rotate}
      </View>
      <View style={[styles.canvas, { height: gap }]} />
      {video({ height: videoHeight })}
      {collapsed ? (
        <View style={[styles.canvas, styles.fill]} />
      ) : (
        <View style={[styles.chat, styles.fill]}>
          {header('focusPortrait')}
          {chat}
        </View>
      )}
      {collapsed && (
        <View style={styles.canvas}>{header('focusPortraitCollapsed')}</View>
      )}
      <View
        style={[
          collapsed ? styles.column : styles.canvas,
          { height: insets.bottom },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  landscape: { ...StyleSheet.absoluteFill, flexDirection: 'row' },
  videoArea: { flex: 1 },
  controls: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: space['44'],
  },
  exit: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  hint: { alignSelf: 'center' },
  column: { backgroundColor: colors.black },
  chat: { flex: 1, backgroundColor: colors.shadow },
  portrait: { ...StyleSheet.absoluteFill },
  portraitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: color.background.canvas,
  },
  canvas: { backgroundColor: color.background.canvas },
  fill: { flex: 1 },
});
