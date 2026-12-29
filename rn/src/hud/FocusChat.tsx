import { ComponentProps } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { InputChat, space, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { ChatPanel, useKeyboardLift } from './ChatPanel';
import { FocusMode } from './FocusMode';
import { HUD_SIZES, Insets } from './layout';
import { ChatSuggestions, useChatInput } from './useChatInput';
import type { ChatInput } from './useChatInput';

const noop = () => {};

type PanelProps = Omit<
  ComponentProps<typeof ChatPanel>,
  'docked' | 'input' | 'insets'
>;

/** Landscape typing: the field and its suggestions above the keyboard, from HUD margin to HUD margin.
 * Rendered by Focus Mode across the window, so the stretch over the video takes touches (a child of
 * the chat column would be clipped to it). */
function DockedTyping({
  input,
  insets,
  keyboardHeight,
  size,
}: {
  input: ChatInput;
  insets: Insets;
  keyboardHeight: number;
  size: 'small' | 'big';
}) {
  const { height } = useWindowDimensions();
  const [keyboard, relayout] = useKeyboardLift(noop, keyboardHeight, height);
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.layer,
        {
          top: insets.top,
          left: insets.left,
          right: insets.right,
          bottom: keyboard + space.xs,
        },
      ]}
    >
      <View
        testID="keyboard-relayout"
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        style={[styles.relayout, { height: 1 + (relayout % 2) }]}
      />
      <View style={styles.suggestions}>
        <ChatSuggestions input={input} size={size} />
      </View>
      <InputChat
        autoFocus
        value={input.text}
        onChangeText={input.setText}
        onSend={input.submit}
        placeholder={t('CHAT_MESSAGE_NEARBY')}
        sendLabel={t('CHAT_SEND')}
        size="small"
        style={styles.field}
        selection={input.forced}
        onSelectionChange={input.onSelectionChange}
      />
    </View>
  );
}

/** Focus Mode's chat: the column holds the history and the resting field, and the typing field lives
 * in a layer over the whole window; both read the same draft. */
export function FocusChat({
  focus,
  panel,
  insets,
}: {
  focus: Omit<ComponentProps<typeof FocusMode>, 'chat' | 'typing'>;
  panel: PanelProps;
  insets: Insets;
}) {
  const writing = panel.mode === 'writing';
  const input = useChatInput({
    draft: panel.draft,
    writing,
    nearby: panel.nearby,
    onSend: panel.onSend,
    onMode: panel.onMode,
  });
  return (
    <FocusMode
      {...focus}
      onCollapse={() => {
        input.setText('');
        focus.onCollapse();
      }}
      chat={<ChatPanel {...panel} docked input={input} insets={insets} />}
      typing={
        writing && !panel.portrait ? (
          <DockedTyping
            input={input}
            insets={insets}
            keyboardHeight={panel.keyboardHeight ?? 0}
            size="small"
          />
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  layer: {
    position: 'absolute',
    justifyContent: 'flex-end',
    gap: space['2xs'],
  },
  relayout: { position: 'absolute', left: 0, top: 0, width: 1 },
  // A long list loses its top rows: the ones next to the field stay in view.
  suggestions: {
    flexShrink: 1,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  field: { height: u(HUD_SIZES.chatTypingInputHeight / 2) },
});
