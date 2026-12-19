import { useState } from 'react';
import {
  NativeSyntheticEvent,
  Platform,
  StyleProp,
  StyleSheet,
  TextInput,
  TextInputSelectionChangeEventData,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { SendButton } from './SendButton';
import { alpha, color, colors, fonts, radius, space } from './tokens';
import { u } from './scale';

/** The chat message field, built on `Input/Field`: placeholder while closed, and while focused
 * (keyboard open) a darker box with a Lavender border and the SEND action (`SendButton`), disabled
 * while there is nothing to send. `large` is the 38 px version. Width comes from the container.
 * `selection` / `onSelectionChange` let the caller move the caret after filling in a suggestion.
 * Figma Input/Chat: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1212-863
 */
export function InputChat({
  value,
  onChangeText,
  onSend,
  placeholder,
  sendLabel,
  size = 'small',
  autoFocus = false,
  editable = true,
  selection,
  onSelectionChange,
  style,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  placeholder: string;
  /** The SEND label, already translated. */
  sendLabel: string;
  size?: 'small' | 'large';
  autoFocus?: boolean;
  editable?: boolean;
  selection?: { start: number; end: number };
  onSelectionChange?: (
    e: NativeSyntheticEvent<TextInputSelectionChangeEventData>,
  ) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const [focused, setFocused] = useState(autoFocus);
  const large = size === 'large';
  return (
    <View
      style={[
        styles.box,
        large && styles.boxLarge,
        focused && styles.focused,
        style,
      ]}
    >
      <TextInput
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={color.text.placeholder}
        autoFocus={autoFocus}
        editable={editable}
        selection={selection}
        onSelectionChange={onSelectionChange}
        // Figma's caret is white: iOS tints caret and handles with selectionColor, Android has cursorColor.
        cursorColor={colors.white}
        selectionColor={Platform.OS === 'ios' ? colors.white : undefined}
        // Landscape Android otherwise swaps the screen for its full-screen text editor.
        disableFullscreenUI
        returnKeyType="send"
        blurOnSubmit={false}
        onSubmitEditing={onSend}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.input, large && styles.inputLarge]}
      />
      {focused && (
        <SendButton
          label={sendLabel}
          onPress={onSend}
          size={size}
          disabled={!value.trim()}
        />
      )}
    </View>
  );
}

/** Figma's 1 px stroke sits inside the box without taking layout space: the padding gives it back. */
const STROKE = u(0.5);

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['10'],
    paddingVertical: space.sm - STROKE,
    paddingHorizontal: space.md - STROKE,
    borderRadius: radius.lg,
    borderWidth: STROKE,
    borderColor: color.border.disabled,
    backgroundColor: alpha['black-40'],
  },
  boxLarge: {
    gap: space.md,
    paddingVertical: space['20'] - STROKE,
    paddingHorizontal: space.lg - STROKE,
  },
  focused: {
    borderColor: colors.lavenderLight,
    backgroundColor: alpha['black-70'],
  },
  // `Card/Body` and `Input/Chat Large`: TextInput takes no AppText variant.
  input: {
    flex: 1,
    padding: 0,
    fontFamily: fonts.medium,
    fontSize: u(11),
    lineHeight: u(13.5),
    color: colors.snow,
    // The box's border marks focus: no browser focus ring on web (RN types no 'none').
    ...Platform.select({
      web: { outlineStyle: 'none' } as unknown as TextStyle,
    }),
  },
  inputLarge: { fontSize: u(19), lineHeight: u(23.5) },
});
