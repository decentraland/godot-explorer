import { useState } from 'react';
import { Keyboard, ScrollView } from 'react-native';
import type {
  NativeSyntheticEvent,
  TextInputSelectionChangeEventData,
} from 'react-native';
import { CommandList, MentionList } from '@dcl/ui-native';
import {
  applyCommand,
  commandQuery,
  isHelpCommand,
  matchCommands,
} from './commands';
import { applyMention, matchProfiles, mentionQuery } from './mentions';
import type { ChatMode } from './hudState';
import type { ChatProfile } from './types';
import { fullName } from './useChatFeed';

/** What the player is typing, with the `/` and `@` suggestions it calls for. */
export function useChatInput({
  draft = '',
  writing,
  nearby,
  closeOnSend = false,
  onSend,
  onMode,
}: {
  draft?: string;
  writing: boolean;
  nearby: ChatProfile[];
  closeOnSend?: boolean;
  onSend: (text: string) => void;
  onMode: (mode: ChatMode) => void;
}) {
  const [text, setText] = useState(draft);
  const [caret, setCaret] = useState(draft.length);
  const [forced, setForced] = useState<
    { start: number; end: number } | undefined
  >();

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
    // While the input is mounted: Android leaves the keyboard up over a removed input.
    Keyboard.dismiss();
    if (message.startsWith('/')) {
      onMode(isHelpCommand(message) ? 'open' : 'closed');
    } else {
      onMode(closeOnSend ? 'closed' : 'open');
    }
  };

  const fillInput = (next: { text: string; caret: number }) => {
    setText(next.text);
    setForced({ start: next.caret, end: next.caret });
  };

  return {
    text,
    setText,
    forced,
    commands,
    mentions,
    submit,
    onSelectionChange: (
      e: NativeSyntheticEvent<TextInputSelectionChangeEventData>,
    ) => {
      setCaret(e.nativeEvent.selection.start);
      setForced(undefined);
    },
    pickCommand: (i: number) => fillInput(applyCommand(text, commands[i])),
    pickMention: (i: number) =>
      fillInput(applyMention(text, caret, fullName(mentions[i]))),
  };
}

export type ChatInput = ReturnType<typeof useChatInput>;

/** The command list, else the mention list, else nothing. */
export function ChatSuggestions({
  input,
  size,
}: {
  input: ChatInput;
  size: 'small' | 'big';
}) {
  if (input.commands.length) {
    return (
      <CommandList
        items={input.commands}
        size={size}
        onSelect={input.pickCommand}
      />
    );
  }
  if (input.mentions.length) {
    return (
      <MentionList
        size={size}
        items={input.mentions.map(p => ({
          name: p.name,
          tag: p.tag,
          type: p.claimed ? 'claimed' : 'unclaimed',
          nameColor: p.color,
        }))}
        onSelect={input.pickMention}
      />
    );
  }
  return null;
}

/** The suggestions in a scroll view: a list taller than the room above the keyboard starts at its first
 * row and scrolls, and a tap picks a row without closing the keyboard. */
export function ScrollingSuggestions({
  input,
  size,
}: {
  input: ChatInput;
  size: 'small' | 'big';
}) {
  return (
    <ScrollView
      style={scrollStyle}
      bounces={false}
      keyboardShouldPersistTaps="handled"
    >
      <ChatSuggestions input={input} size={size} />
    </ScrollView>
  );
}

const scrollStyle = { flexGrow: 0, flexShrink: 1 } as const;
