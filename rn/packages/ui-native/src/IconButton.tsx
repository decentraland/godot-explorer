import { Animated, StyleSheet } from 'react-native';
import { Icon, IconName } from './Icon';
import { PressableBase } from './internal/PressableBase';
import { NotificationBadge } from './NotificationBadge';
import { alpha, border, colors, iconSize, radius } from './tokens';
import { u } from './scale';
import { useTogglePop } from './useTogglePop';

/** Figma's icon-only button family — `variant="filled"` covers both `Button/Discover` (`big`,
 * 94×96, purple overlay) and `Button/Filter` (default, 54×54, black overlay); `variant="outline"`
 * is `Button/Social` (54×54, 2px border, used for accept/cancel-style circular actions);
 * `variant="primary"` is `Button/Primary` `Text=False` (the 54×54 Ruby JumpIn square; `big` is the
 * 60×60 Dice square with a 54 glyph). Colors
 * are passed directly, not a `tone` enum — this family's palette varies per concrete use (purple
 * nav overlay vs. black filter overlay vs. a semantic accept/cancel border) in a way a shared tone
 * system can't express without forcing unrelated cases through the same few names.
 * Figma Button/Filter: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=4-1554
 * Figma Button/Discover: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=4-1222
 * Figma Button/Social: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=300-383
 */
export function IconButton({
  icon,
  onPress,
  variant = 'filled',
  big = false,
  selected = false,
  disabled = false,
  /** `variant="filled"` Filter only: `Background=Off` draws the glyph alone, with the same per-state
   * colours. */
  background = true,
  /** `variant="filled"` Filter only: `Badge=true`, the red dot that marks an applied filter. */
  badge = false,
  /** `variant="outline"` only: the border and icon colour while pressed, for a semantic
   * accept/cancel flash (e.g. `colors.ruby` for cancel, a green rarity colour for accept).
   * Defaults to no change — only the background darkens on press. */
  accentColor,
  pressed: forcePressed = false,
  size,
  popOnSelect = false,
  accessibilityLabel,
}: {
  icon: IconName;
  onPress: () => void;
  variant?: 'filled' | 'outline' | 'primary';
  /** `variant="filled"`: the Large Discover size (94×96) instead of the Filter size (54×54);
   * `variant="primary"`: the 60×60 Medium square instead of the 54×54 Small one. */
  big?: boolean;
  selected?: boolean;
  disabled?: boolean;
  background?: boolean;
  badge?: boolean;
  accentColor?: string;
  /** `variant="outline"` only: draws Figma's `State=Pressed` without a touch. */
  pressed?: boolean;
  /** The square's side in dp, for frames that draw a scaled Discover button or Primary square
   * (the event sheet's 32 dp rows); corner and glyph keep the variant's proportions. With
   * `background={false}` it is the glyph's size, and the button is the glyph alone (the place
   * sheet's favourite heart). */
  size?: number;
  /** `variant="filled"` only: the glyph pops when a tap selects it (like, dislike). */
  popOnSelect?: boolean;
  accessibilityLabel: string;
}) {
  const pop = useTogglePop(selected);
  const scaled = (box: {
    width: number;
    height: number;
    borderRadius: number;
  }) =>
    size
      ? {
          width: u(size),
          height: (box.height * u(size)) / box.width,
          borderRadius: (box.borderRadius * u(size)) / box.width,
        }
      : null;
  const glyph = (base: number, box: { width: number }) =>
    size ? (base * u(size)) / box.width : base;
  if (variant === 'outline') {
    return (
      <PressableBase
        onPress={onPress}
        disabled={disabled}
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled, selected }}
        style={touched => {
          const pressed = touched || forcePressed;
          return [
            styles.outline,
            {
              backgroundColor: disabled
                ? colors.black30
                : pressed
                ? colors.black60
                : colors.black40,
              borderColor: disabled
                ? colors.textDisabled
                : pressed
                ? accentColor ?? colors.snow
                : colors.snow,
            },
          ];
        }}
      >
        {touched => (
          <Icon
            name={icon}
            size={iconSize.iconButton}
            color={((touched || forcePressed) && accentColor) || colors.snow}
          />
        )}
      </PressableBase>
    );
  }
  if (variant === 'primary') {
    return (
      <PressableBase
        onPress={onPress}
        disabled={disabled}
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled }}
        style={pressed => [
          big ? styles.primaryBig : styles.primary,
          scaled(big ? styles.primaryBig : styles.primary),
          {
            backgroundColor: disabled
              ? colors.rubyDisabled
              : pressed
              ? colors.rubyPressed
              : colors.ruby,
          },
        ]}
      >
        <Icon
          name={icon}
          size={
            big
              ? glyph(27, styles.primaryBig)
              : glyph(iconSize.buttonSm, styles.primary)
          }
          color={
            disabled ? (big ? colors.snow10 : colors.textDisabled) : colors.snow
          }
        />
      </PressableBase>
    );
  }
  const bare = !big && !background && size !== undefined;
  // Filter has one `Tap-Selected` state for both the press and the selection.
  const iconColor = (pressed: boolean) =>
    disabled
      ? big
        ? colors.white30
        : colors.snow10
      : selected || pressed
      ? colors.lavenderLight
      : colors.snow;
  return (
    <PressableBase
      onPress={() => {
        if (popOnSelect) pop.arm();
        onPress();
      }}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected }}
      style={pressed =>
        big
          ? [
              styles.big,
              size ? scaled(styles.big) : null,
              {
                backgroundColor: disabled
                  ? colors.glass20
                  : selected
                  ? alpha['purple-70']
                  : pressed
                  ? colors.glassPressed
                  : colors.glass,
              },
            ]
          : bare
          ? null
          : [
              styles.medium,
              background && {
                backgroundColor: disabled
                  ? colors.black30
                  : selected || pressed
                  ? colors.black60
                  : colors.black40,
              },
            ]
      }
    >
      {pressed => (
        <>
          <Animated.View style={pop.style}>
            <Icon
              name={icon}
              size={
                big ? glyph(26, styles.big) : bare ? size : iconSize.iconButton
              }
              color={iconColor(pressed)}
            />
          </Animated.View>
          {badge && !big && <NotificationBadge style={styles.badge} />}
        </>
      )}
    </PressableBase>
  );
}

const styles = StyleSheet.create({
  big: {
    width: u(47),
    height: u(48),
    borderRadius: radius.xl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  medium: {
    width: u(27),
    height: u(27),
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: { position: 'absolute', top: u(-2), right: u(-2) },
  outline: {
    width: u(27),
    height: u(27),
    borderRadius: radius.sm,
    borderWidth: border.thin,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: {
    width: u(27),
    height: u(27),
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBig: {
    width: u(30),
    height: u(30),
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
