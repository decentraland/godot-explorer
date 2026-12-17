import { StyleProp, StyleSheet, TextStyle } from 'react-native';
import { AppText, TextVariant } from './AppText';
import { color, colors } from './tokens';
import { u } from './scale';

export type ByLineVariant = 'body' | 'emphasis' | 'pill';

const NAME: Record<ByLineVariant, TextVariant> = {
  body: 'B1',
  emphasis: 'B2',
  pill: 'Pill/Large',
};

/** "By" in Lavender Light, then the creator: B1 (`body`, the place modal), B2 (`emphasis`, the
 * loading screen) or `Pill/Large` in White 70 (`pill`, the Discover sheets). One paragraph, so
 * a long name wraps under the label unless `numberOfLines` cuts it. */
export function ByLine({
  label,
  name,
  variant = 'body',
  numberOfLines,
  style,
}: {
  /** The translated "By". */
  label: string;
  name: string;
  variant?: ByLineVariant;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
}) {
  return (
    <AppText
      variant="B1"
      numberOfLines={numberOfLines}
      style={[variant === 'pill' && styles.pillLine, style]}
    >
      <AppText
        variant="B1"
        style={[styles.label, variant === 'pill' && styles.pillLine]}
      >
        {label}{' '}
      </AppText>
      <AppText
        variant={NAME[variant]}
        style={variant === 'pill' ? styles.pillName : styles.name}
      >
        {name}
      </AppText>
    </AppText>
  );
}

const styles = StyleSheet.create({
  label: { color: colors.lavenderLight },
  name: { color: color.text.primary },
  pillLine: { lineHeight: u(15.5) },
  pillName: { color: colors.white70 },
});
