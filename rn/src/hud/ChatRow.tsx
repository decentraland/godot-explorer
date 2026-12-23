import {
  ChatMessage,
  ChatMessageContext,
  ChatMessagePart,
  ChatMessageType,
} from '@dcl/ui-native';
import { t } from '../i18n';
import {
  rowKind,
  Segment,
  tokenize,
  TokenizeContext,
  truncateReduced,
} from './chatModel';
import { CHAT_COMMANDS } from './commands';
import type { ChatLine, ChatProfile, SystemKind } from './types';

const SYSTEM_TYPE: Record<SystemKind, ChatMessageType> = {
  info: 'systemInfo',
  error: 'systemAlert',
  success: 'systemSuccess',
  help: 'commandList',
};

const helpCommands = () =>
  CHAT_COMMANDS.flatMap(c =>
    c.description
      ? [
          {
            name: c.name,
            description: t(c.description),
            example: c.example && t(c.example),
          },
        ]
      : [],
  );

/** One chat line as a `Chat/Message`: sender and message, a system reply or the `/help` list; the
 * same row serves the closed-chat list, the open chat and the typing chat (`context`). */
export function ChatRow({
  line,
  profile,
  ctx,
  context,
  fill = false,
  size = 'small',
  reduce = false,
  onLink,
  onProfile,
}: {
  line: ChatLine;
  profile?: ChatProfile;
  ctx: TokenizeContext;
  context: ChatMessageContext;
  fill?: boolean;
  size?: 'small' | 'big';
  /** Notification mode: long messages are cut at 80 characters. */
  reduce?: boolean;
  onLink?: (segment: Segment) => void;
  /** Opens the sender's profile; the system has none. */
  onProfile?: () => void;
}) {
  const kind = rowKind(line, profile);
  const text = reduce ? truncateReduced(line.message) : line.message;
  if (kind === 'system') {
    const help = line.kind === 'help';
    return (
      <ChatMessage
        type={SYSTEM_TYPE[line.kind ?? 'info']}
        message={help ? t('CHAT_HELP_TITLE') : text}
        commands={help ? helpCommands() : undefined}
        context={context}
        size={size}
        fill={fill}
      />
    );
  }
  const segments = tokenize(text, ctx);
  const parts: ChatMessagePart[] = segments.map(segment =>
    segment.kind === 'text'
      ? { text: segment.text }
      : {
          text: segment.text,
          kind: segment.kind === 'mention' ? 'mention' : 'link',
          onPress: onLink && (() => onLink(segment)),
        },
  );
  return (
    <ChatMessage
      type={
        kind === 'own'
          ? 'own'
          : segments.some(s => s.kind === 'mention')
          ? 'mention'
          : 'default'
      }
      sender={
        profile
          ? {
              name: profile.name,
              tag: profile.tag,
              type: profile.claimed ? 'claimed' : 'unclaimed',
              nameColor: profile.color,
              onPress: onProfile,
            }
          : { name: t('COMMON_UNKNOWN_USER') }
      }
      message={parts}
      context={context}
      size={size}
      fill={fill}
    />
  );
}
