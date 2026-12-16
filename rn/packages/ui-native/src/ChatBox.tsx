import { ReactNode } from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { ChatHeader } from './ChatHeader';
import { alpha, radius, space } from './tokens';

/** The chat window: `Chat/Header` with the channel over a Black 40% box that holds the messages and,
 * under them, the field. `typing` is the chat while the keyboard is up: no header, rounder bottom
 * corners, and the field lives outside, above the keyboard. `suggestions` (`MentionList`,
 * `CommandList`) cover the bottom of the box. `big` is the vertical chat: roomier body, and the header
 * stays while typing. Size comes from `style`.
 * Figma (chat file, not a design-system component): https://www.figma.com/design/a2U7k7484MNHxGvsPUV6XQ/DCL-RL-ChatPortrait?node-id=479-4775
 */
export function ChatBox({
  title,
  children,
  field,
  suggestions,
  typing = false,
  big = false,
  style,
}: {
  /** The channel, shown in the header of the open chat. */
  title?: string;
  /** The messages. */
  children: ReactNode;
  field?: ReactNode;
  suggestions?: ReactNode;
  typing?: boolean;
  big?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={style}>
      {(!typing || big) && title !== undefined && (
        <ChatHeader title={title} size={big ? 'big' : 'small'} />
      )}
      <View
        style={[
          styles.body,
          big && styles.bodyBig,
          typing ? styles.typing : styles.open,
          big && styles.openBig,
        ]}
      >
        {children}
        {field}
        {!!suggestions && <View style={styles.suggestions}>{suggestions}</View>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: space.md,
    padding: space.xs,
    backgroundColor: alpha['black-40'],
  },
  bodyBig: { padding: space.md },
  openBig: {
    flex: 1,
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
  },
  open: {
    borderBottomLeftRadius: radius.sm,
    borderBottomRightRadius: radius.sm,
  },
  typing: {
    flex: 1,
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
  },
  suggestions: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '100%',
    overflow: 'hidden',
  },
});
