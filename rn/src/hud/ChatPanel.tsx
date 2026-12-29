import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChatBox,
  ChatMessageContext,
  IconButton,
  InputChat,
  space,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { ChatRow } from './ChatRow';
import { Segment, TokenizeContext } from './chatModel';
import {
  ChatInput,
  ChatSuggestions,
  ScrollingSuggestions,
  useChatInput,
} from './useChatInput';
import type { ChatMode } from './hudState';
import {
  HUD_PORTRAIT_BUTTON,
  HUD_PORTRAIT_PANEL_GAP,
  HUD_SIZES,
  Insets,
} from './layout';
import type { ChatLine, ChatProfile } from './types';

const noop = () => {};

/** The vertical chat starts under the Chat and flip buttons, which sit a gap below the notch. */
const portraitTop = (insets: Insets) =>
  insets.top +
  space['30'] +
  u(HUD_PORTRAIT_BUTTON / 2) +
  HUD_PORTRAIT_PANEL_GAP;

/** Where the typing chat's bottom edge sits: the distance from the window's bottom to the keyboard's top
 * plus the gap. */
export function typingBottom(
  lift: number,
  gap: number,
  restingBottom: number,
): number {
  return lift ? lift + gap : restingBottom;
}

/** The keyboard's distance from the window's bottom, from its top edge (`screenY`, in screen
 * coordinates, equal to the window's while the window fills the screen, as on the supported targets).
 * That is the same whether or not the OS counts the navigation bar in `height`; `height` stands in
 * when the event carries no `screenY`. */
export function keyboardLift(
  frame: { screenY?: number; height: number },
  windowHeight: number,
): number {
  return frame.screenY && frame.screenY < windowHeight
    ? windowHeight - frame.screenY
    : frame.height;
}

/** When, after a `keyboardDidShow`, the panel forces a layout pass (ms). */
const RELAYOUT_MS = [100, 250, 500];
/** A pass that saw the keyboard move schedules another this much later, at most `RELAYOUT_EXTRA` times. */
const RELAYOUT_AGAIN_MS = 250;
const RELAYOUT_EXTRA = 6;

/** The keyboard's lift in dp, plus a counter that moves on each forced layout pass. Android sends the
 * event from a layout listener and the Godot host lays out too little while the keyboard slides up, so
 * the first frame is mid-animation; a layout pass after it makes RN read the settled frame and send it.
 * Passes go on while the reported lift keeps changing. */
export function useKeyboardLift(
  onHide: () => void,
  initial: number,
  windowHeight: number,
  active = true,
): [number, number] {
  const [lift, setLift] = useState(initial);
  const [pass, setPass] = useState(0);
  const hideRef = useRef(onHide);
  hideRef.current = onHide;
  const start = useRef(initial);
  const windowRef = useRef(windowHeight);
  windowRef.current = windowHeight;
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    let timers: ReturnType<typeof setTimeout>[] = [];
    let current = start.current;
    let seenByPass = current;
    let extra = 0;
    const stop = () => timers.forEach(clearTimeout);
    const run = () => {
      setPass(n => n + 1);
      if (current !== seenByPass && extra < RELAYOUT_EXTRA) {
        extra += 1;
        timers.push(setTimeout(run, RELAYOUT_AGAIN_MS));
      }
      seenByPass = current;
    };
    const show = Keyboard.addListener('keyboardDidShow', e => {
      const next = keyboardLift(e.endCoordinates, windowRef.current);
      const moved = next !== current;
      current = next;
      setLift(next);
      if (moved || !timers.length) {
        stop();
        extra = 0;
        seenByPass = next;
        timers = RELAYOUT_MS.map((ms, i) =>
          setTimeout(
            i === RELAYOUT_MS.length - 1 ? run : () => setPass(n => n + 1),
            ms,
          ),
        );
      }
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      stop();
      timers = [];
      current = 0;
      setLift(0);
      hideRef.current();
    });
    return () => {
      stop();
      show.remove();
      hide.remove();
    };
  }, [active]);
  return [lift, pass];
}

type ChatPanelProps = {
  mode: Exclude<ChatMode, 'closed'>;
  lines: ChatLine[];
  profiles: Record<string, ChatProfile>;
  nearby: ChatProfile[];
  ctx: TokenizeContext;
  insets: Insets;
  /** Gallery: text already typed, and the keyboard the typing chat sits on. */
  draft?: string;
  keyboardHeight?: number;
  /** The vertical chat: full width under the buttons, in the big sizes. */
  portrait?: boolean;
  closeOnSend?: boolean;
  /** Focus Mode: fills its container under a header the host draws, which also owns Back. */
  docked?: boolean;
  /** Docked: the text being typed, owned by the host so the landscape field can live in its window layer. */
  input?: ChatInput;
  onMode: (mode: ChatMode) => void;
  onSend: (text: string) => void;
  /** Opens the sender's profile (a name tapped in the list). */
  onProfile?: (address: string) => void;
  onLink: (segment: Segment) => void;
};

/** Open chat: the Nearby history under the HUD buttons with a field that starts typing. Typing: the
 * history from the top of the screen down to an input as wide as the screen above the keyboard,
 * with the command (`/`) and mention (`@`) suggestions over the history's bottom.
 * Without a host `input`, the panel owns the one it types into. */
export function ChatPanel(props: ChatPanelProps) {
  return props.input ? (
    <ChatPanelView {...props} input={props.input} />
  ) : (
    <OwnInputPanel {...props} />
  );
}

function OwnInputPanel(props: ChatPanelProps) {
  const input = useChatInput({
    draft: props.draft,
    writing: props.mode === 'writing',
    nearby: props.nearby,
    closeOnSend: props.closeOnSend,
    onSend: props.onSend,
    onMode: props.onMode,
  });
  return <ChatPanelView {...props} input={input} />;
}

function ChatPanelView({
  mode,
  lines,
  profiles,
  ctx,
  insets,
  keyboardHeight = 0,
  portrait = false,
  docked = false,
  input,
  onMode,
  onLink,
  onProfile,
}: ChatPanelProps & { input: ChatInput }) {
  const writing = mode === 'writing';
  const closeInput = useCallback(() => {
    Keyboard.dismiss();
    onMode('open');
  }, [onMode]);
  const { height: windowHeight } = useWindowDimensions();
  // Docked landscape typing lives in the host's layer, which follows the keyboard itself.
  const liftsHere = !docked || portrait;
  const [keyboard, relayout] = useKeyboardLift(
    writing ? closeInput : noop,
    keyboardHeight,
    windowHeight,
    liftsHere,
  );
  const scroll = useRef<ScrollView>(null);
  const atBottom = useRef(true);
  const [away, setAway] = useState(false);
  const { text, setText, forced, commands, mentions, submit } = input;
  const home = useSafeAreaInsets().bottom;

  useEffect(() => {
    if (docked) {
      return undefined;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onMode(writing ? 'open' : 'closed');
      return true;
    });
    return () => sub.remove();
  }, [docked, writing, onMode]);

  // Each mode mounts its own history, which starts at the latest line.
  useEffect(() => {
    atBottom.current = true;
    setAway(false);
  }, [writing]);

  const jumpToLatest = () => {
    scroll.current?.scrollToEnd({ animated: true });
    atBottom.current = true;
    setAway(false);
  };

  const size = portrait ? 'big' : 'small';
  const history = (context: ChatMessageContext) => (
    <ScrollView
      ref={scroll}
      style={
        portrait || docked
          ? styles.fill
          : writing
          ? styles.typingMessages
          : styles.openMessages
      }
      contentContainerStyle={[
        styles.messagesContent,
        portrait && styles.messagesBig,
      ]}
      scrollEventThrottle={64}
      onContentSizeChange={() => {
        if (atBottom.current) {
          scroll.current?.scrollToEnd({ animated: false });
        }
      }}
      onScroll={e => {
        const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
        atBottom.current =
          contentOffset.y + layoutMeasurement.height >=
          contentSize.height - space.md;
        setAway(!atBottom.current);
      }}
    >
      {lines.map(line => (
        <ChatRow
          key={line.id}
          line={line}
          profile={profiles[line.address]}
          ctx={ctx}
          context={portrait ? 'vertical' : context}
          size={portrait ? 'big' : 'small'}
          fill={writing}
          onLink={onLink}
          onProfile={
            line.address && onProfile
              ? () => onProfile(line.address)
              : undefined
          }
        />
      ))}
    </ScrollView>
  );

  if (docked) {
    const field = (typing: boolean) => (
      <InputChat
        autoFocus={typing}
        editable={typing}
        value={typing ? text : ''}
        onChangeText={typing ? setText : noop}
        onSend={typing ? submit : noop}
        placeholder={t('CHAT_MESSAGE_NEARBY')}
        sendLabel={t('CHAT_SEND')}
        size={portrait ? 'large' : 'small'}
        style={typing && !portrait ? styles.typingInput : undefined}
        selection={typing ? forced : undefined}
        onSelectionChange={typing ? input.onSelectionChange : undefined}
      />
    );
    return (
      <View
        style={[
          styles.fill,
          portrait ? styles.dockedBig : styles.docked,
          writing && portrait && styles.dockedWriting,
          writing && portrait && { marginBottom: Math.max(0, keyboard - home) },
        ]}
      >
        {liftsHere && (
          <View
            testID="keyboard-relayout"
            pointerEvents="none"
            importantForAccessibility="no-hide-descendants"
            style={[styles.relayout, { height: 1 + (relayout % 2) }]}
          />
        )}
        <View style={[styles.fill, portrait && styles.dockedHistory]}>
          {history('chatOpen')}
          {away && (
            <View style={styles.dockedJump}>
              <IconButton
                icon="chevronDown"
                accessibilityLabel={t('CHAT_JUMP_TO_LATEST')}
                onPress={jumpToLatest}
              />
            </View>
          )}
          {portrait && writing && !!(commands.length || mentions.length) && (
            <View style={styles.dockedSuggestions}>
              <ScrollingSuggestions input={input} size={size} />
            </View>
          )}
        </View>
        {writing && portrait ? (
          field(true)
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('CHAT_MESSAGE_NEARBY')}
            onPress={() => onMode('writing')}
          >
            <View pointerEvents="none">{field(false)}</View>
          </Pressable>
        )}
      </View>
    );
  }

  if (writing) {
    return (
      <View
        style={[
          styles.typing,
          portrait && { top: portraitTop(insets), gap: space.xs },
          {
            left: insets.left,
            right: insets.right,
            bottom: typingBottom(
              keyboard,
              portrait ? space.sm : space.xs,
              insets.bottom,
            ),
          },
        ]}
      >
        <View
          testID="keyboard-relayout"
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          style={[styles.relayout, { height: 1 + (relayout % 2) }]}
        />
        <ChatBox
          typing
          big={portrait}
          title={portrait ? t('CHAT_HEADER_NEARBY') : undefined}
          style={portrait ? styles.fill : styles.typingBox}
          suggestions={
            commands.length || mentions.length ? (
              <ChatSuggestions input={input} size={size} />
            ) : undefined
          }
        >
          {history('typing')}
        </ChatBox>
        <InputChat
          autoFocus
          value={text}
          onChangeText={setText}
          onSend={submit}
          placeholder={t('CHAT_MESSAGE_NEARBY')}
          sendLabel={t('CHAT_SEND')}
          size={portrait ? 'large' : 'small'}
          selection={forced}
          onSelectionChange={input.onSelectionChange}
          style={portrait ? undefined : styles.typingInput}
        />
      </View>
    );
  }

  return (
    <View
      style={[
        styles.open,
        portrait && styles.openBig,
        portrait
          ? {
              top: portraitTop(insets),
              left: insets.left,
              right: insets.right,
              bottom: insets.bottom,
            }
          : {
              top: insets.top + u(HUD_SIZES.menu / 2) + space['10'],
              left: insets.left,
            },
      ]}
    >
      <ChatBox
        title={t('CHAT_HEADER_NEARBY')}
        big={portrait}
        style={portrait ? styles.fill : styles.openBox}
        field={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('CHAT_MESSAGE_NEARBY')}
            onPress={() => onMode('writing')}
          >
            <View pointerEvents="none">
              <InputChat
                size={portrait ? 'large' : 'small'}
                editable={false}
                value={text}
                onChangeText={noop}
                onSend={noop}
                placeholder={t('CHAT_MESSAGE_NEARBY')}
                sendLabel={t('CHAT_SEND')}
              />
            </View>
          </Pressable>
        }
      >
        {history('chatOpen')}
      </ChatBox>
      {away && (
        <View style={portrait && styles.jumpBig}>
          <IconButton
            icon="chevronDown"
            accessibilityLabel={t('CHAT_JUMP_TO_LATEST')}
            onPress={jumpToLatest}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  open: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.xs,
  },
  openBox: { width: u(HUD_SIZES.chatPanelWidth / 2) },
  openMessages: { height: u(HUD_SIZES.chatMessagesHeight / 2) },
  openBig: { alignItems: 'stretch' },
  fill: { flex: 1 },
  messagesBig: { gap: space.sm, paddingHorizontal: space.xs },
  jumpBig: { position: 'absolute', right: space.md, bottom: u(48) },
  messagesContent: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    gap: space.xs,
  },
  typing: { position: 'absolute', top: 0, gap: space['2xs'] },
  relayout: { position: 'absolute', left: 0, top: 0, width: 1 },
  typingBox: { flex: 1, width: u(HUD_SIZES.chatTypingWidth / 2) },
  typingMessages: { flex: 1 },
  docked: {
    gap: space.md,
    paddingTop: space.xs,
    paddingHorizontal: space.xs,
    paddingBottom: space.md,
  },
  dockedBig: {
    gap: space.md,
    paddingTop: space['40'],
    paddingHorizontal: space.lg,
    paddingBottom: space['40'],
  },
  dockedWriting: { paddingTop: 0, paddingBottom: space['14'] },
  dockedHistory: { marginLeft: -space.xs, marginRight: space['40'] },
  dockedSuggestions: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '100%',
    overflow: 'hidden',
  },
  dockedJump: { position: 'absolute', right: space.xs, bottom: space.xs },
  typingInput: { height: u(HUD_SIZES.chatTypingInputHeight / 2) },
});
