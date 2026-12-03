import { Pressable, StyleSheet, View } from 'react-native';
import { Badge } from './Badge';
import { Icon, IconName } from './Icon';
import { alpha, color, colors } from './tokens';
import { u } from './scale';

/** Translucent round in-world HUD button (chat, emotes, menu). `badge={true}` is the red
 * new-messages dot at the top right (Figma `Badge=true`); a number shows a count pill.
 * Figma Button/HUD: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1045-3217
 */
export function HudCircleButton({
  icon,
  label,
  onPress,
  badge,
  active = false,
  size = 40,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  badge?: boolean | number;
  active?: boolean;
  size?: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { width: u(size), height: u(size), borderRadius: u(size / 2) },
        active && styles.active,
        pressed && styles.pressed,
      ]}
    >
      <Icon name={icon} size={size * 0.5} color={color.icon.hud} />
      {badge !== undefined && badge !== false && (
        <View style={typeof badge === 'number' ? styles.count : styles.dot}>
          <Badge count={typeof badge === 'number' ? badge : undefined} />
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(36,3,59,0.6)',
    borderWidth: 1,
    borderColor: alpha['white-30'],
  },
  active: { backgroundColor: colors.purple350 },
  pressed: { opacity: 0.8 },
  count: { position: 'absolute', top: -u(2), right: -u(2) },
  dot: { position: 'absolute', top: 0, right: u(0.5) },
});
