import { ComponentProps } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppText } from './AppText';
import { LinearFill } from './Gradient';
import { NameChat } from './NameChat';
import { color, colors, fonts, radius, space } from './tokens';
import { u } from './scale';

export type ChatMessageType = 'default' | 'own' | 'mention';
/** Where the chat is: the bubble's max width follows it; `vertical` fills its container. */
export type ChatMessageContext = 'inGame' | 'chatOpen' | 'typing' | 'vertical';

const MAX_WIDTH: Record<Exclude<ChatMessageContext, 'vertical'>, number> = {
  inGame: u(168),
  chatOpen: u(217),
  typing: u(352),
};

/** Figma's 2 px `Mention` border, Ruby into Magenta, with the stroke's own handles. */
const MENTION_BORDER = [
  { offset: 0, color: colors.ruby },
  { offset: 1, color: colors.lavender },
];

/** A chat bubble: `NameChat` over the message. `mention` (a message that mentions you) starts with
 * the `@name` in bold `text/link` and the text wraps under it. `big` (32 px text) is for vertical.
 * Figma Chat/Message: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1227-22
 */
export function ChatMessage({
  sender,
  message,
  mention,
  type = 'default',
  context = 'inGame',
  size = 'small',
}: {
  sender: Omit<ComponentProps<typeof NameChat>, 'size'>;
  message: string;
  /** The `@name` a `mention` message starts with. */
  mention?: string;
  type?: ChatMessageType;
  context?: ChatMessageContext;
  size?: 'small' | 'big';
}) {
  const big = size === 'big';
  const corner = big ? radius.lg : radius.sm;
  return (
    <View
      style={[
        styles.bubble,
        big && styles.bubbleBig,
        styles[type],
        context === 'vertical' ? styles.fill : { maxWidth: MAX_WIDTH[context] },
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
      <NameChat {...sender} size={size} />
      <AppText variant={big ? 'Body/Large' : 'Caption3'} style={styles.message}>
        {type === 'mention' && !!mention && (
          <Text style={styles.atName}>{`${mention} `}</Text>
        )}
        {message}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: {
    alignSelf: 'flex-start',
    gap: u(2.67),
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
  // Shadow at 50% and Purple 450 at 80%: raw opacities in Figma, no token.
  default: { backgroundColor: `${colors.shadow}80` },
  own: { backgroundColor: color.surface.navbar },
  mention: { backgroundColor: `${colors.purple450}CC` },
  message: { color: colors.white },
  atName: { fontFamily: fonts.bold, color: color.text.link },
});
