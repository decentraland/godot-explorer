import { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppText } from './AppText';
import { LinearFill } from './Gradient';
import { Icon, IconName } from './Icon';
import { NameChat } from './NameChat';
import { color, colors, fonts, radius, space } from './tokens';
import { u } from './scale';

export type ChatMessageType =
  | 'default'
  | 'own'
  | 'mention'
  | 'systemInfo'
  | 'systemAlert'
  | 'systemSuccess'
  | 'commandList';
/** One command of a `commandList` message. */
export type ChatCommand = {
  /** As typed, e.g. `/goto`. */
  name: string;
  description: string;
  example?: string;
};
/** A run of a message with its own look: `mention` is an `@name` (bold `text/link`), `link` a place,
 * world or url (`text/link`). Tappable when it has `onPress`. */
export type ChatMessagePart = {
  text: string;
  kind?: 'mention' | 'link';
  onPress?: () => void;
};
/** Where the chat is: the bubble's max width follows it; `vertical` fills its container. */
export type ChatMessageContext = 'inGame' | 'chatOpen' | 'typing' | 'vertical';

const MAX_WIDTH: Record<Exclude<ChatMessageContext, 'vertical'>, number> = {
  inGame: u(168),
  chatOpen: u(217),
  typing: u(352),
};

/** The client's own replies (command help, errors, confirmations): icon and italic text, no sender. */
const SYSTEM: Partial<
  Record<ChatMessageType, { icon: IconName; color: string }>
> = {
  systemInfo: { icon: 'info', color: color.status.warning },
  systemAlert: { icon: 'alert', color: color.status.alert },
  systemSuccess: { icon: 'success', color: color.status.success },
};

/** Figma's 2 px `Mention` border, Ruby into Magenta, with the stroke's own handles. */
const MENTION_BORDER = [
  { offset: 0, color: colors.ruby },
  { offset: 1, color: colors.lavender },
];

/** A chat bubble: `NameChat` over the message. `mention` (a message that mentions you) starts with
 * the `@name` in `text/link` (bold, regular in `big`) and the text wraps under it. `system*` types are one row, icon and
 * italic message, with no sender. `commandList` is the reply to `/help`: `message` is its title and
 * `commands` go under it, at the context's full width. `big` (28 px text) is for vertical. `fill`
 * stretches the bubble to its container, as the typing chat draws its rows.
 * Figma Chat/Message: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1227-22
 */
export function ChatMessage({
  sender,
  message,
  mention,
  commands = [],
  type = 'default',
  context = 'inGame',
  size = 'small',
  fill = false,
}: {
  /** Required except for the `system*` and `commandList` types, which have no sender. */
  sender?: Omit<ComponentProps<typeof NameChat>, 'size'>;
  /** The text, or its runs when parts of it are mentions or links. */
  message: string | ChatMessagePart[];
  /** The `@name` a `mention` message starts with. */
  mention?: string;
  /** The commands a `commandList` message lists. */
  commands?: ChatCommand[];
  type?: ChatMessageType;
  context?: ChatMessageContext;
  size?: 'small' | 'big';
  fill?: boolean;
}) {
  const big = size === 'big';
  const corner = big ? radius.lg : radius.sm;
  const width =
    context === 'vertical'
      ? styles.fill
      : [{ maxWidth: MAX_WIDTH[context] }, fill && styles.fill];
  const plain =
    typeof message === 'string' ? message : message.map(p => p.text).join('');
  const system = SYSTEM[type];
  if (system) {
    return (
      <View
        style={[
          styles.bubble,
          styles.system,
          big && styles.systemBig,
          styles.default,
          width,
        ]}
      >
        <Icon name={system.icon} size={big ? 27 : 16} color={system.color} />
        <AppText
          variant={big ? 'MessageChat/Big' : 'Caption3'}
          style={[styles.systemText, { color: system.color }]}
        >
          {plain}
        </AppText>
      </View>
    );
  }
  if (type === 'commandList') {
    const strong = big ? 'Badge/Title' : 'Tooltip/Long';
    const strongSize = big && styles.commandStrongBig;
    const body = big ? 'MessageChat/Big' : 'Caption3';
    return (
      <View
        style={[
          styles.bubble,
          styles.commandList,
          big && styles.commandListBig,
          styles.default,
          width,
          context !== 'vertical' && styles.fullWidth,
        ]}
      >
        <View style={[styles.commandTitle, big && styles.commandTitleBig]}>
          <Icon name="info" size={big ? 27 : 16} color={color.text.primary} />
          <AppText
            variant={strong}
            style={[styles.command, styles.shrink, strongSize]}
          >
            {plain}
          </AppText>
        </View>
        <View style={[styles.commands, big && styles.commandsBig]}>
          {commands.map(command => (
            <View key={command.name}>
              <AppText variant={strong} style={[styles.command, strongSize]}>
                {command.name}
              </AppText>
              <AppText variant={body} style={styles.command}>
                {command.description}
              </AppText>
              {!!command.example && (
                <AppText
                  variant={body}
                  style={[styles.command, styles.commandExample]}
                >
                  {command.example}
                </AppText>
              )}
            </View>
          ))}
        </View>
      </View>
    );
  }
  return (
    <View
      style={[
        styles.bubble,
        big && styles.bubbleBig,
        styles[type as 'default' | 'own' | 'mention'],
        width,
      ]}
    >
      {type === 'mention' && (
        <LinearFill
          stops={MENTION_BORDER}
          start={{ x: 0.83, y: -0.71 }}
          end={{ x: 0.38, y: 1.41 }}
          stroke={u(1)}
          radius={corner}
        />
      )}
      {sender && <NameChat {...sender} size={size} />}
      <AppText
        variant={big ? 'MessageChat/Big' : 'Caption3'}
        style={styles.message}
      >
        {type === 'mention' && !!mention && (
          <Text style={[styles.atName, big && styles.atNameBig]}>
            {`${mention} `}
          </Text>
        )}
        {typeof message === 'string'
          ? message
          : message.map((part, i) => (
              <Text
                key={`${i}-${part.text}`}
                style={[
                  part.kind && PART_STYLE[part.kind],
                  part.kind === 'mention' && big && styles.atNameBig,
                ]}
                onPress={part.onPress}
              >
                {part.text}
              </Text>
            ))}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    alignSelf: 'flex-start',
    gap: space['3xs'],
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
  },
  bubbleBig: {
    gap: space['10'],
    paddingVertical: space['14'],
    paddingHorizontal: space['20'],
    borderRadius: radius.lg,
  },
  fill: { alignSelf: 'stretch' },
  system: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['3xs'],
    paddingVertical: space['3xs'],
  },
  systemBig: {
    gap: space.xs,
    paddingVertical: space.xs,
    paddingHorizontal: space['20'],
    borderRadius: radius.lg,
  },
  // Figma sets these in Inter Italic 400 with no text style.
  systemText: { flexShrink: 1, fontFamily: fonts.italic },
  commandList: {
    gap: space['3xs'],
    paddingTop: space['3xs'],
    paddingBottom: space.xs,
  },
  commandListBig: {
    gap: space.xs,
    paddingTop: space.xs,
    paddingBottom: space['14'],
    paddingHorizontal: space['20'],
    borderRadius: radius.lg,
  },
  fullWidth: { width: '100%' },
  commandTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['3xs'],
  },
  commandTitleBig: { gap: space.xs },
  shrink: { flexShrink: 1 },
  commands: { gap: space.sm, paddingLeft: space.xl },
  commandsBig: { gap: space['20'], paddingLeft: space['54'] },
  command: { color: color.text.primary },
  commandExample: { fontFamily: fonts.italic },
  // Figma keeps `Badge/Title` here with only the size overridden to 28.
  commandStrongBig: { fontSize: u(14) },
  // Shadow at 50% and Modal (#4C147C) at 80%: raw opacities in Figma, no token.
  default: { backgroundColor: `${colors.shadow}80` },
  own: { backgroundColor: color.surface.navbar },
  mention: { backgroundColor: `${colors.modal}CC` },
  message: { color: colors.white },
  atName: { fontFamily: fonts.bold, color: color.text.link },
  // Figma draws the Big mention's `@name` in Regular, the small ones in Bold.
  atNameBig: { fontFamily: fonts.regular },
  link: { color: color.text.link },
});

const PART_STYLE = { mention: styles.atName, link: styles.link } as const;
