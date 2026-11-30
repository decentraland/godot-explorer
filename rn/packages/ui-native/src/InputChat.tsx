import { useState } from 'react';
import {
  Pressable,
  StyleProp,
  StyleSheet,
  TextInput,
  View,
  ViewStyle,
} from 'react-native';
import { AppText } from './AppText';
import { alpha, border, color, colors, fonts, radius, space } from './tokens';
import { u } from './scale';

/** The chat message field, built on `Input/Field`: placeholder while closed, and while focused
 * (keyboard open) a darker box with a Lavender border and the SEND action. `large` is the 38 px
 * version. Width comes from the container.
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
        returnKeyType="send"
        blurOnSubmit={false}
        onSubmitEditing={onSend}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.input, large && styles.inputLarge]}
      />
      {focused && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={sendLabel}
          onPress={onSend}
          hitSlop={u(6)}
        >
          <AppText
            variant={large ? 'Btn/XLarge' : 'Btn/Small'}
            style={styles.send}
          >
            {sendLabel}
          </AppText>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['10'],
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.lg,
    borderWidth: border.thin,
    borderColor: color.border.disabled,
    backgroundColor: alpha['black-40'],
  },
  boxLarge: {
    gap: space.md,
    paddingVertical: space['20'],
    paddingHorizontal: space.lg,
  },
  focused: {
    borderColor: colors.lavender,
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
  },
  inputLarge: { fontSize: u(19), lineHeight: u(23.5) },
  send: { color: colors.lavender },
});
