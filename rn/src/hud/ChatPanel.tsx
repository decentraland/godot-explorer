import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Keyboard,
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
import { HUD_SIZES, Insets } from './layout';
import type { ChatLine, ChatProfile } from './types';
import { fullName } from './useChatFeed';

const noop = () => {};

/** Keyboard height in dp; the typing chat sits on top of it. */
function useKeyboardHeight(onHide: () => void, initial: number): number {
  const [height, setHeight] = useState(initial);
  const hideRef = useRef(onHide);
  hideRef.current = onHide;
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', e =>
      setHeight(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      setHeight(0);
      hideRef.current();
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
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
  onMode: (mode: ChatMode) => void;
  onSend: (text: string) => void;
  onLink: (segment: Segment) => void;
}) {
  const writing = mode === 'writing';
  const closeInput = useCallback(() => {
    Keyboard.dismiss();
    onMode('open');
  }, [onMode]);
  const keyboard = useKeyboardHeight(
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

  const history = (context: ChatMessageContext) => (
    <ScrollView
      ref={scroll}
      style={writing ? styles.typingMessages : styles.openMessages}
      contentContainerStyle={styles.messagesContent}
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
          context={context}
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
          {
            left: insets.left,
            right: insets.right,
            bottom: keyboard ? keyboard + space.xs : insets.bottom,
          },
        ]}
      >
        <ChatBox
          typing
          style={styles.typingBox}
          suggestions={
            commands.length ? (
              <CommandList
                items={commands}
                onSelect={i => fillInput(applyCommand(text, commands[i]))}
              />
            ) : mentions.length ? (
              <MentionList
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
          selection={forced}
          onSelectionChange={e => {
            setCaret(e.nativeEvent.selection.start);
            setForced(undefined);
          }}
          style={styles.typingInput}
        />
      </View>
    );
  }

  return (
    <View
      style={[
        styles.open,
        {
          top: insets.top + u(HUD_SIZES.menu / 2) + space['10'],
          left: insets.left,
        },
      ]}
    >
      <ChatBox
        title={t('CHAT_HEADER_NEARBY')}
        style={styles.openBox}
        field={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('CHAT_MESSAGE_NEARBY')}
            onPress={() => onMode('writing')}
          >
            <View pointerEvents="none">
              <InputChat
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
        <IconButton
          icon="chevronDown"
          accessibilityLabel={t('CHAT_JUMP_TO_LATEST')}
          onPress={() => {
            scroll.current?.scrollToEnd({ animated: true });
            atBottom.current = true;
            setAway(false);
          }}
        />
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
  messagesContent: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    gap: space.xs,
  },
  typing: { position: 'absolute', top: 0, gap: space['2xs'] },
  typingBox: { flex: 1, width: u(HUD_SIZES.chatTypingWidth / 2) },
  typingMessages: { flex: 1 },
  typingInput: { height: u(HUD_SIZES.chatTypingInputHeight / 2) },
});
