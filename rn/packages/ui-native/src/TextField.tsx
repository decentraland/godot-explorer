import { ReactNode, Ref, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TextStyle,
  View,
} from 'react-native';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { color, colors, fonts } from './tokens';
import { u } from './scale';
import { t } from './i18n';

/** The hint and error line under the box; `reserveHint` keeps this much room while it is empty. */
const HINT_LINE = u(12);

export const counterLabel = (length: number, max: number): string =>
  `${length}/${max}`;

/** Figma `Input/Labeled` + `Input/Field`: label, optional counter, clear X while focused, and the
 * Focus (Lavender Light) / Error (`status/danger`) borders. Disabled is a palette state, not a dim.
 * Figma Input/Field: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=562-4820
 * Figma Input/Labeled: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=562-4890
 * Figma Input/Counter: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=562-5035
 */
export function TextField({
  label,
  required = false,
  value,
  onChangeText,
  placeholder,
  multiline = false,
  maxLength,
  showCounter = false,
  error,
  helper,
  disabled = false,
  onClear,
  autoCapitalize,
  keyboardType,
  counterBelow = false,
  helperAbove = false,
  suffix,
  multilineHeight,
  autoFocus = false,
  inputRef,
  secureTextEntry = false,
  onFocusChange,
  accessibilityLabel,
  reserveHint = false,
}: {
  label: string;
  /** Adds the `text/accent` asterisk of a required field after the label. */
  required?: boolean;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  multiline?: boolean;
  maxLength?: number;
  showCounter?: boolean;
  error?: string;
  helper?: string;
  disabled?: boolean;
  onClear?: () => void;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  keyboardType?: 'default' | 'url' | 'email-address' | 'numeric';
  /** Under the box, trailing any helper or error. `start` aligns a lone counter to the label. */
  counterBelow?: boolean | 'start';
  /** Helper under the label instead of under the box (an error still shows under the box). */
  helperAbove?: boolean;
  /** Static content between the text and the clear X (a `#1234` tag). */
  suffix?: ReactNode;
  /** Height in dp of a multiline box. */
  multilineHeight?: number;
  autoFocus?: boolean;
  /** Lets the caller focus the field (a Modal's `onShow`). */
  inputRef?: Ref<TextInput>;
  secureTextEntry?: boolean;
  /** Told when the field gains or loses focus, for a caller that validates on blur. */
  onFocusChange?: (focused: boolean) => void;
  /** Read by screen readers when the visible label is drawn elsewhere (defaults to `label`). */
  accessibilityLabel?: string;
  /** Keeps the hint row's height while it is empty, so an error does not move what follows. */
  reserveHint?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const showClear = focused && value.length > 0 && !disabled && !!onClear;
  const hint = error ?? (helperAbove ? undefined : helper);
  const counter =
    showCounter && maxLength !== undefined ? (
      <AppText
        variant="caption"
        style={[
          styles.counter,
          disabled && styles.textDisabled,
          !!error && styles.errorText,
          !error && value.length >= maxLength && styles.counterMax,
        ]}
      >
        {counterLabel(value.length, maxLength)}
      </AppText>
    ) : null;
  return (
    <View style={styles.root}>
      {(!!label || (!counterBelow && !!counter)) && (
        <View
          style={[
            styles.labelRow,
            helperAbove && !!helper && styles.withHelper,
          ]}
        >
          <AppText
            variant="body"
            style={[styles.label, disabled && styles.labelDisabled]}
          >
            {label}
            {required && <Text style={styles.required}>*</Text>}
          </AppText>
          {!counterBelow && counter}
        </View>
      )}
      {helperAbove && !!helper && (
        <AppText variant="caption" style={styles.helperAbove}>
          {helper}
        </AppText>
      )}
      <View
        style={[
          styles.box,
          multiline && styles.boxMultiline,
          multiline &&
            multilineHeight !== undefined && {
              minHeight: u(multilineHeight),
            },
          focused && styles.focused,
          !!error && styles.error,
          disabled && styles.boxDisabled,
        ]}
      >
        <TextInput
          ref={inputRef}
          accessibilityLabel={accessibilityLabel ?? label}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={disabled ? colors.white20 : colors.white50}
          multiline={multiline}
          maxLength={maxLength}
          editable={!disabled}
          autoFocus={autoFocus}
          secureTextEntry={secureTextEntry}
          autoCapitalize={autoCapitalize}
          keyboardType={keyboardType}
          onFocus={() => {
            setFocused(true);
            onFocusChange?.(true);
          }}
          onBlur={() => {
            setFocused(false);
            onFocusChange?.(false);
          }}
          style={[
            styles.input,
            disabled && styles.textDisabled,
            multiline && styles.inputMultiline,
          ]}
        />
        {suffix}
        {showClear && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('APP_CLEAR')}
            hitSlop={8}
            onPress={onClear}
          >
            <Icon name="close" size={20} />
          </Pressable>
        )}
      </View>
      {counterBelow && counter ? (
        <View
          style={[
            styles.descriptionRow,
            counterBelow === 'start' && styles.startCounter,
          ]}
        >
          {hint ? (
            <AppText
              variant="caption"
              style={[
                styles.hint,
                styles.hintInRow,
                !!error && styles.errorText,
              ]}
            >
              {hint}
            </AppText>
          ) : counterBelow === 'start' ? null : (
            <View />
          )}
          {counter}
        </View>
      ) : (
        (!!hint || reserveHint) && (
          <AppText
            variant="caption"
            style={[
              styles.hint,
              reserveHint && styles.hintReserved,
              !!error && styles.errorText,
            ]}
          >
            {hint}
          </AppText>
        )
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignSelf: 'stretch' },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: u(9.5),
  },
  withHelper: { marginBottom: u(5) },
  startCounter: { marginTop: u(4) },
  /** Figma `Input-Label`: Medium 30 px in a 36 px line, so Android and web agree on the baseline. */
  label: {
    fontFamily: fonts.medium,
    fontSize: u(15),
    lineHeight: u(18),
    color: colors.snow,
  },
  labelDisabled: { color: colors.white30 },
  required: { color: color.text.accent },
  box: {
    minHeight: u(35),
    borderRadius: u(6),
    paddingHorizontal: u(8),
    gap: u(5),
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.black40,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  boxMultiline: {
    alignItems: 'flex-start',
    paddingVertical: u(8),
    minHeight: u(108),
  },
  boxDisabled: { backgroundColor: colors.black30 },
  focused: { borderColor: colors.lavenderLight },
  error: { borderColor: colors.danger },
  input: {
    // Android scrolls only the focused input above the keyboard, not its surrounding box.
    alignSelf: 'stretch',
    flex: 1,
    padding: 0,
    fontFamily: fonts.medium,
    fontSize: u(15),
    color: colors.snow,
    // The field's own border marks focus: no browser focus ring on web (RN types no 'none').
    ...Platform.select({
      web: { outlineStyle: 'none' } as unknown as TextStyle,
    }),
  },
  textDisabled: { color: colors.white20 },
  inputMultiline: { textAlignVertical: 'top' },
  helperAbove: {
    marginBottom: u(5),
    paddingBottom: u(4),
    fontFamily: fonts.regular,
    fontSize: u(11),
    color: colors.pearl,
  },
  counter: { fontFamily: fonts.regular, fontSize: u(10), color: colors.pearl },
  counterMax: { color: colors.ruby200 },
  descriptionRow: {
    marginTop: u(2),
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: u(8),
  },
  hint: {
    marginTop: u(4),
    fontFamily: fonts.regular,
    fontSize: u(10),
    lineHeight: HINT_LINE,
    color: colors.pearl,
  },
  hintInRow: { marginTop: 0, flexShrink: 1 },
  hintReserved: { minHeight: HINT_LINE },
  errorText: { color: colors.danger },
});
