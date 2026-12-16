import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { colors, space } from './tokens';
import { u } from './scale';

/** The strip across the bottom of a place's image that warns how much it may download: Shadow 90%,
 * an `Icon/Base` Alert and a `Caption1` line, centred. Figma draws it in the Discover sheets ("Alets
 * data"), not as a component. `HeroImage` places it.
 */
export function DataNotice({
  message,
  style,
}: {
  message: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.strip, style]}>
      <Icon name="alert" size={16} color={colors.snow} />
      <AppText variant="Caption1">{message}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    height: u(24),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space['10'],
    backgroundColor: colors.shadow90,
  },
});
