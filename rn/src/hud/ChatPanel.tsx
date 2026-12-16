import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import {
  ChatBox,
  ChatMessageContext,
  CommandList,
  IconButton,
  InputChat,
  MentionList,
  space,
  u,
} from '@dcl/ui-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { ChatRow } from './ChatRow';
import { Segment, TokenizeContext } from './chatModel';
import {
  applyCommand,
  commandQuery,
  isHelpCommand,
  matchCommands,
} from './commands';
import { applyMention, matchProfiles, mentionQuery } from './mentions';
import type { ChatMode } from './hudState';
import {
  HUD_PORTRAIT_BUTTON,
  HUD_PORTRAIT_PANEL_GAP,
  HUD_SIZES,
  Insets,
} from './layout';
import type { ChatLine, ChatProfile } from './types';
import { fullName } from './useChatFeed';

const noop = () => {};

/** The vertical chat starts under the Chat and flip buttons, which sit a gap below the notch. */
const portraitTop = (insets: Insets) =>
  insets.top +
  space['30'] +
  u(HUD_PORTRAIT_BUTTON / 2) +
  HUD_PORTRAIT_PANEL_GAP;

/** Where the typing chat's bottom edge sits. Android reports the keyboard without the navigation bar
 * under it (ime minus system bars), so that bar is added back; iOS reports it down to the screen's edge,
 * home indicator included. */
export function typingBottom(
  keyboard: number,
  deviceBottom: number,
  gap: number,
  restingBottom: number,
  os: string = Platform.OS,
): number {
  if (!keyboard) {
    return restingBottom;
  }
  return keyboard + (os === 'android' ? deviceBottom : 0) + gap;
}

/** When, after a `keyboardDidShow`, the panel forces a layout pass (ms). */
const RELAYOUT_MS = [100, 250, 500];

/** Keyboard height in dp, plus a counter that moves on each forced layout pass. Android sends the event
 * from a layout listener and the Godot host lays out too little while the keyboard slides up, so the
 * first height is mid-animation; a layout pass after it makes RN read the settled frame and send it. */
function useKeyboardHeight(
  onHide: () => void,
  initial: number,
): [number, number] {
  const [height, setHeight] = useState(initial);
  const [pass, setPass] = useState(0);
  const hideRef = useRef(onHide);
  hideRef.current = onHide;
  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = [];
    const stop = () => timers.forEach(clearTimeout);
    const show = Keyboard.addListener('keyboardDidShow', e => {
      setHeight(e.endCoordinates.height);
      stop();
      timers = RELAYOUT_MS.map(ms => setTimeout(() => setPass(n => n + 1), ms));
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      stop();
      setHeight(0);
      hideRef.current();
    });
    return () => {
      stop();
      show.remove();
      hide.remove();
    };
  }, []);
  return [height, pass];
}

/** Open chat: the Nearby history under the HUD buttons with a field that starts typing. Typing: the
 * history from the top of the screen down to an input as wide as the screen above the keyboard,
 * with the command (`/`) and mention (`@`) suggestions over the history's bottom. */
export function ChatPanel({
  mode,
  lines,
  profiles,
  nearby,
  ctx,
  insets,
  draft = '',
  keyboardHeight = 0,
  portrait = false,
  onMode,
  onSend,
  onLink,
}: {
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
  onMode: (mode: ChatMode) => void;
  onSend: (text: string) => void;
  onLink: (segment: Segment) => void;
}) {
  const writing = mode === 'writing';
  const closeInput = useCallback(() => {
    Keyboard.dismiss();
    onMode('open');
  }, [onMode]);
  const device = useSafeAreaInsets();
  const [keyboard, relayout] = useKeyboardHeight(
    writing ? closeInput : noop,
    keyboardHeight,
  );
  const scroll = useRef<ScrollView>(null);
  const atBottom = useRef(true);
  const [away, setAway] = useState(false);
  const [text, setText] = useState(draft);
  const [caret, setCaret] = useState(draft.length);
  const [forced, setForced] = useState<
    { start: number; end: number } | undefined
  >();

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onMode(writing ? 'open' : 'closed');
      return true;
    });
    return () => sub.remove();
  }, [writing, onMode]);

  // Each mode mounts its own history, which starts at the latest line.
  useEffect(() => {
    atBottom.current = true;
    setAway(false);
  }, [writing]);

  const command = writing ? commandQuery(text, caret) : null;
  const commands = command === null ? [] : matchCommands(command);
  const mention =
    writing && command === null ? mentionQuery(text, caret) : null;
  const mentions = mention === null ? [] : matchProfiles(mention, nearby);

  const submit = () => {
    const message = text.trim();
    if (!message) {
      return;
    }
    onSend(message);
    setText('');
    if (message.startsWith('/')) {
      // While the input is mounted: Android leaves the keyboard up over a removed input.
      Keyboard.dismiss();
      onMode(isHelpCommand(message) ? 'open' : 'closed');
    }
  };

  const fillInput = (next: { text: string; caret: number }) => {
    setText(next.text);
    setForced({ start: next.caret, end: next.caret });
  };

  const size = portrait ? 'big' : 'small';
  const history = (context: ChatMessageContext) => (
    <ScrollView
      ref={scroll}
      style={
        portrait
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
        />
      ))}
    </ScrollView>
  );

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
              device.bottom,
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
            commands.length ? (
              <CommandList
                items={commands}
                size={size}
                onSelect={i => fillInput(applyCommand(text, commands[i]))}
              />
            ) : mentions.length ? (
              <MentionList
                size={size}
                items={mentions.map(p => ({
                  name: p.name,
                  tag: p.tag,
                  type: p.claimed ? 'claimed' : 'unclaimed',
                  nameColor: p.color,
                }))}
                onSelect={i =>
                  fillInput(applyMention(text, caret, fullName(mentions[i])))
                }
              />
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
          onSelectionChange={e => {
            setCaret(e.nativeEvent.selection.start);
            setForced(undefined);
          }}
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
            onPress={() => {
              scroll.current?.scrollToEnd({ animated: true });
              atBottom.current = true;
              setAway(false);
            }}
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
  typingInput: { height: u(HUD_SIZES.chatTypingInputHeight / 2) },
});
