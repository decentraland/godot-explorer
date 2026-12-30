import { Pressable, StyleSheet, View } from 'react-native';
import { Badge } from './Badge';
import { LinearFill, RadialFill } from './Gradient';
import { Icon, IconName } from './Icon';
import { alpha, color, colors, minTouchTarget } from './tokens';
import { u } from './scale';

const BACK = [
  { offset: 0, color: alpha['midnight-violet-90'] },
  { offset: 1, color: alpha['shadow-90'] },
];

/** `HUD/Glass` light at -45°: a hairline rim lit at the top-left and bottom-right, faint between.
 * Matched by angle to a Figma capture; a circle spans 0.15-0.85 of a 45° gradient across its box. */
const SHINE = [
  { offset: 0.15, color: colors.snow, opacity: 0.24 },
  { offset: 0.32, color: colors.snow, opacity: 0.05 },
  { offset: 0.5, color: colors.snow, opacity: 0 },
  { offset: 0.68, color: colors.snow, opacity: 0.11 },
  { offset: 0.85, color: colors.snow, opacity: 0.28 },
];

/** The glyph's box in the 66 px button by Figma `Type`: 46, but Rotate draws its glyph at 60. */
const GLYPH_BOX: Partial<Record<IconName, number>> = { rotate: 60 };

/** The badge is drawn for the 33 dp landscape button; the vertical one (44 dp) scales it with the button. */
const BADGE_BASE_SIZE = 33;

/** Paint opacity of the back by Figma `State`. */
const BACK_OPACITY = { default: 0.8, pressed: 1, selected: 0.9 } as const;

/** Translucent round in-world HUD button (chat, emotes, close). `active` is Figma `State=Selected`
 * (filled `activeIcon` when given). `badge={true}` is the red new-messages dot at the top right;
 * a number shows a count pill. The `HUD/Glass` refraction has no RN equivalent: only its glow and
 * light are drawn.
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
  glyphOffset = 0,
}: {
  icon: IconName;
  activeIcon?: IconName;
  label: string;
  onPress: () => void;
  badge?: boolean | number;
  active?: boolean;
  size?: number;
  /** Moves the glyph down by this many dp, for a frame that draws it off the button's centre. */
  glyphOffset?: number;
}) {
  const round = { borderRadius: u(size / 2) };
  const scale = size / BADGE_BASE_SIZE;
  const badgeBox =
    typeof badge === 'number'
      ? { top: -u(2 * scale), right: -u(2 * scale) }
      : { top: 0, right: u(0.5 * scale) };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      hitSlop={Math.max(0, (minTouchTarget - u(size)) / 2)}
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
            <View style={[styles.glow, round]} pointerEvents="none" />
            <View style={styles.shine} pointerEvents="none">
              <LinearFill
                stops={SHINE}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                stroke={u(0.5)}
                radius={u(size / 2)}
              />
            </View>
            {state !== 'default' && (
              <View style={[styles.stroke, round]} pointerEvents="none" />
            )}
            {pressed && (
              <View style={[styles.outline, round]} pointerEvents="none" />
            )}
            <View style={{ transform: [{ translateY: glyphOffset }] }}>
              <Icon
                name={active ? activeIcon : icon}
                size={
                  (size * (GLYPH_BOX[active ? activeIcon : icon] ?? 46)) / 66
                }
                color={color.icon.hud}
              />
            </View>
            {badge !== undefined && badge !== false && (
              <View
                style={[styles.badge, badgeBox, { transform: [{ scale }] }]}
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
  shine: StyleSheet.absoluteFill,
  // Its own view: toggling a border on the glow view drops the inset glow on Android.
  stroke: {
    ...StyleSheet.absoluteFill,
    borderWidth: u(0.5),
    borderColor: color.icon.hud,
  },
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
  badge: { position: 'absolute', transformOrigin: 'top right' },
});
