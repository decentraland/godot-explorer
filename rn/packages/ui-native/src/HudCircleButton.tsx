import { Pressable, StyleSheet, View } from 'react-native';
import { Badge } from './Badge';
import { RadialFill } from './Gradient';
import { Icon, IconName } from './Icon';
import { alpha, color } from './tokens';
import { u } from './scale';

const BACK = [
  { offset: 0, color: alpha['midnight-violet-90'] },
  { offset: 1, color: alpha['shadow-90'] },
];

/** Paint opacity of the back by Figma `State`. */
const BACK_OPACITY = { default: 0.8, pressed: 1, selected: 0.9 } as const;

/** Translucent round in-world HUD button (chat, emotes, close). `active` is Figma `State=Selected`
 * (filled `activeIcon` when given). `badge={true}` is the red new-messages dot at the top right;
 * a number shows a count pill. The `HUD/Glass` refraction has no RN equivalent: only its glow is drawn.
 * Figma Button/HUD: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1045-3217
 */
export function HudCircleButton({
  icon,
  activeIcon = icon,
  label,
  onPress,
  badge,
  active = false,
  size = 40,
}: {
  icon: IconName;
  activeIcon?: IconName;
  label: string;
  onPress: () => void;
  badge?: boolean | number;
  active?: boolean;
  size?: number;
}) {
  const round = { borderRadius: u(size / 2) };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.button, { width: u(size), height: u(size) }, round]}
    >
      {({ pressed }) => {
        const state = pressed ? 'pressed' : active ? 'selected' : 'default';
        return (
          <>
            <View
              style={[styles.back, round, { opacity: BACK_OPACITY[state] }]}
              pointerEvents="none"
            >
              <RadialFill stops={BACK} />
            </View>
            <View
              style={[styles.glow, round, state !== 'default' && styles.stroke]}
              pointerEvents="none"
            />
            {pressed && (
              <View style={[styles.outline, round]} pointerEvents="none" />
            )}
            <Icon
              name={active ? activeIcon : icon}
              size={(size * 46) / 66}
              color={color.icon.hud}
            />
            {badge !== undefined && badge !== false && (
              <View
                style={typeof badge === 'number' ? styles.count : styles.dot}
              >
                <Badge count={typeof badge === 'number' ? badge : undefined} />
              </View>
            )}
          </>
        );
      }}
    </Pressable>
  );
}

// `HUD/Glass` inner glow: not a colour token in Figma either.
const GLOW = 'rgba(209,173,255,0.5)';

const styles = StyleSheet.create({
  button: { alignItems: 'center', justifyContent: 'center' },
  back: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
  glow: {
    ...StyleSheet.absoluteFill,
    boxShadow: [
      { inset: true, offsetX: 0, offsetY: 0, blurRadius: u(1.5), color: GLOW },
    ],
  },
  stroke: { borderWidth: u(0.5), borderColor: color.icon.hud },
  // Figma: a 2 px icon/hud stroke under a 4 px layer blur.
  outline: {
    ...StyleSheet.absoluteFill,
    boxShadow: [
      { offsetX: 0, offsetY: 0, blurRadius: u(2), color: color.icon.hud },
      {
        inset: true,
        offsetX: 0,
        offsetY: 0,
        blurRadius: u(2),
        spreadDistance: u(0.5),
        color: color.icon.hud,
      },
    ],
  },
  count: { position: 'absolute', top: -u(2), right: -u(2) },
  dot: { position: 'absolute', top: 0, right: u(0.5) },
});
