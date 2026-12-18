import { ReactNode } from 'react';
import {
  Pressable,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { colors } from './tokens';

/** Figma `Modal/Scrim`: Black 40% over the whole container, closing what it covers on a tap.
 * Figma also blurs what is under it, which a view cannot do to its siblings: the screen below
 * blurs itself. `strong` is Black 60%, the dialogs' stand-in for that blur. `children` sit on top.
 * Figma Modal/Scrim: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=591-118
 */
export function Scrim({
  onPress,
  accessibilityLabel,
  strong = false,
  style,
  children,
}: {
  onPress?: () => void;
  accessibilityLabel?: string;
  strong?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  return (
    <View style={[styles.fill, strong && styles.strong, style]}>
      {onPress ? (
        <Pressable
          accessibilityLabel={accessibilityLabel}
          style={StyleSheet.absoluteFill}
          onPress={onPress}
        />
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, backgroundColor: colors.black40 },
  strong: { backgroundColor: colors.black60 },
});
