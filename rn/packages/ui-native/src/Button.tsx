import { StyleSheet, View } from 'react-native';
import { LinearFill } from './Gradient';
import { Icon, IconName } from './Icon';
import { ButtonLabel } from './internal/ButtonLabel';
import { PressableBase } from './internal/PressableBase';
import {
  border,
  claimGradient,
  colors,
  controlHeight,
  fonts,
  iconSize,
  radius,
  space,
} from './tokens';
import { u } from './scale';

export type ButtonTone =
  | 'primary'
  | 'secondary'
  | 'ghost'
  | 'dark'
  | 'outline'
  | 'reminder'
  | 'claim';

/**
 * Figma Button/Primary: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1-17
 * Figma Button/Secondary: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=2-767
 * Figma Button/Reminder: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=594-589
 */
export function Button({
  label,
  onPress,
  tone = 'primary',
  disabled = false,
  loading = false,
  selected = false,
  big = false,
  small = false,
  medium = false,
  fullWidth = false,
  minWidth,
  icon,
  trailingIcon,
}: {
  label: string;
  onPress: () => void;
  /** `claim` is `Button/Primary` `Type=Claim`: the magenta→Ruby fill, 70% while pressed or
   * `loading`, Purple 200 with a Snow label when disabled.
   * `reminder` is Figma's `Button/Reminder` toggle (bell + "Remind me"): purple overlay by
   * default, Ruby text and border on black when `selected`. The caller swaps the icon. */
  tone?: ButtonTone;
  disabled?: boolean;
  /** Figma `State=Loading`, only for actions that make the user wait: disabled, with three animated
   * dots after the label, so `label` carries none of its own. `reminder` has no Loading. */
  loading?: boolean;
  /** `tone="reminder"` only — the reminder is set. */
  selected?: boolean;
  /** Figma `Button/Primary|Secondary` `Size=Large` — hero CTAs (entry-flow, Settings actions).
   * Height, radius, label and icon size all change per size (96/16, 74/12 or 10, 54/8). */
  big?: boolean;
  /** `Size=Small` — compact inline actions. The default (neither flag) is `Size=Medium`. */
  small?: boolean;
  /** `tone="reminder"` at `Size=Medium` (74 high, 24 px label, 42 px icon), as in the landscape
   * place modal; the reminder is Large (96) otherwise. */
  medium?: boolean;
  /** Figma's `Fill container` width mode (default is `Hug`). */
  fullWidth?: boolean;
  /** Width floor in dp: a short label gets a column-aligned button, a longer translation grows it. */
  minWidth?: number;
  /** Leading icon, drawn in the label colour (Figma's `leadingIcon`). */
  icon?: IconName;
  /** Trailing icon (Figma's `trailingIcon`, e.g. `jumpIn` for `Type=JumpIn`). */
  trailingIcon?: IconName;
}) {
  const inactive = disabled || loading;
  /** `ghost` has no Figma source (see §Disabled below) — everything else gets the explicit
   * `theme.colors.text.disabled` swatch instead of a dimmed tone colour. */
  const reminder = tone === 'reminder';
  const claim = tone === 'claim';
  const labelColor = claim
    ? colors.snow
    : tone === 'ghost'
    ? colors.gray
    : reminder && selected
    ? colors.ruby
    : inactive
    ? colors.textDisabled
    : colors.snow;
  const largeReminder = reminder && !medium;
  const fontSize = big || largeReminder ? u(15) : small ? u(11) : u(12);
  const glyph = big
    ? iconSize.buttonLg
    : small
    ? iconSize.buttonSm
    : iconSize.buttonMd;
  const mediumSize = !big && !small && !largeReminder;
  return (
    <PressableBase
      onPress={onPress}
      disabled={inactive}
      accessibilityLabel={label}
      accessibilityState={{
        disabled: inactive,
        ...(loading && { busy: true }),
        ...(reminder && { selected }),
      }}
      style={pressed => [
        styles.button,
        (big || largeReminder) && styles.big,
        mediumSize && styles.medium,
        small && styles.small,
        fullWidth && styles.fullWidth,
        minWidth !== undefined && { minWidth },
        tone === 'primary' && styles.primary,
        tone === 'secondary' && styles.secondary,
        tone === 'dark' && styles.dark,
        tone === 'outline' && styles.outline,
        claim && styles.claim,
        claim && disabled && styles.claimDisabled,
        (icon || trailingIcon) && styles.withIcon,
        reminder && styles.reminder,
        reminder && selected && styles.reminderSelected,
        // Disabled: Figma gives each tone its own explicit bg/border (`theme.colors.*.disabled`),
        // not a flat dim — a generic opacity wrapper double-darkens tones whose base colour is
        // already translucent (secondary/dark/outline all start at black @ 0.4-0.6).
        inactive && tone === 'primary' && styles.primaryDisabled,
        inactive &&
          (tone === 'secondary' || tone === 'dark') &&
          styles.secondaryDisabled,
        inactive && tone === 'outline' && styles.outlineDisabled,
        // `ghost` and `reminder` have no Figma-sourced disabled swatch — the generic dim is the
        // honest fallback.
        inactive && (tone === 'ghost' || reminder) && styles.genericDisabled,
        // Pressed: real explicit swatches, not an opacity dim — primary's #E1002B isn't reachable
        // by dimming #FF2D55 against an arbitrary background.
        pressed && !inactive && tone === 'primary' && styles.primaryPressed,
        pressed &&
          !inactive &&
          (tone === 'secondary' || tone === 'dark' || tone === 'outline') &&
          styles.darkPressed,
        pressed && !inactive && tone === 'ghost' && styles.genericPressed,
        pressed && !inactive && reminder && !selected && styles.reminderPressed,
      ]}
    >
      {pressed => (
        <>
          {claim && !disabled && (
            <View
              style={[
                styles.claimFill,
                (loading || pressed) && styles.claimDim,
              ]}
              pointerEvents="none"
            >
              <LinearFill stops={claimGradient} angle={90} />
            </View>
          )}
          {icon && (
            <Icon
              name={icon}
              size={reminder ? (largeReminder ? 27 : 21) : glyph}
              color={labelColor}
            />
          )}
          <ButtonLabel
            label={label}
            loading={loading && !reminder}
            style={[styles.label, { color: labelColor, fontSize }]}
          />
          {trailingIcon && (
            <Icon name={trailingIcon} size={glyph} color={labelColor} />
          )}
        </>
      )}
    </PressableBase>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: controlHeight.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.xl,
    gap: space.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  big: { minHeight: controlHeight.lg },
  medium: { borderRadius: radius.lg },
  small: { minHeight: controlHeight.sm, borderRadius: radius.sm },
  label: { fontFamily: fonts.bold, textTransform: 'uppercase' },
  fullWidth: { alignSelf: 'stretch' },
  primary: { backgroundColor: colors.ruby },
  secondary: { backgroundColor: colors.black40 },
  // Figma's stroke is inside: it overlaps the 24 px padding instead of adding to the width.
  outline: {
    backgroundColor: colors.black40,
    borderWidth: border.thin,
    borderColor: colors.snow,
    paddingHorizontal: space.lg - border.thin,
  },
  dark: { backgroundColor: colors.black40 },
  reminder: {
    backgroundColor: colors.glass,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.snow,
  },
  reminderSelected: {
    backgroundColor: colors.black20,
    borderWidth: border.thin,
    borderColor: colors.ruby,
  },
  reminderPressed: { backgroundColor: colors.glassPressed },
  withIcon: { flexDirection: 'row' },
  primaryDisabled: { backgroundColor: colors.rubyDisabled },
  secondaryDisabled: { backgroundColor: colors.black30 },
  outlineDisabled: {
    backgroundColor: colors.black30,
    borderColor: colors.textDisabled,
  },
  genericDisabled: { opacity: 0.5 },
  primaryPressed: { backgroundColor: colors.rubyPressed },
  darkPressed: { backgroundColor: colors.black60 },
  genericPressed: { opacity: 0.85 },
  claim: { overflow: 'hidden' },
  claimDisabled: { backgroundColor: colors.purple200 },
  claimFill: { ...StyleSheet.absoluteFill },
  claimDim: { opacity: 0.7 },
});
