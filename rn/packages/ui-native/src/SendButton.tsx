import { StyleSheet } from 'react-native';
import { AppText } from './AppText';
import { PressableBase } from './internal/PressableBase';
import { color, colors } from './tokens';

/** The SEND action of the chat input: the label alone, Lavender, `purple/250` while pressed and
 * `text/disabled` when there is nothing to send. `large` goes with the large `InputChat`.
 * Figma Button/Send: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1249-136
 */
export function SendButton({
  label,
  onPress,
  size = 'small',
  disabled = false,
}: {
  /** The SEND label, already translated. */
  label: string;
  onPress: () => void;
  size?: 'small' | 'large';
  disabled?: boolean;
}) {
  return (
    <PressableBase
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={label}
      style={() => styles.box}
    >
      {pressed => (
        <AppText
          variant={size === 'large' ? 'Btn/Large' : 'Btn/Small'}
          style={{
            color: disabled
              ? color.text.disabled
              : pressed
              ? colors.purple250
              : colors.lavenderLight,
          }}
        >
          {label}
        </AppText>
      )}
    </PressableBase>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center' },
});
