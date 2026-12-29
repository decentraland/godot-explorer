import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppText } from './AppText';
import { Icon, IconName } from './Icon';
import {
  alpha,
  border,
  color,
  colors,
  elevation,
  fonts,
  minTouchTarget,
  space,
} from './tokens';
import { u } from './scale';

/** `icon` is drawn after the label (a claimed-name seal). */
export type DropdownOption = {
  value: string;
  label: string;
  icon?: IconName;
  iconColor?: string;
};

const FIELD_HEIGHT = 34;
const LIST_GAP = 2;
const FIELD_SLOP = Math.max(0, (minTouchTarget - u(FIELD_HEIGHT)) / 2);

/** Figma `Input/DropdownLabeled`: label + `Input/Dropdown` field + an overlay `Input/OptionsList`
 * (it does not push content) that opens down or up. `readOnly` has no chevron and cannot open;
 * `error` is the Red border plus the message below.
 * Figma Input/Dropdown: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=562-6622
 * Figma Input/DropdownLabeled: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=562-6646
 * Figma Input/OptionsList: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=562-6694
 */
export function Dropdown({
  label,
  required = false,
  value,
  options,
  onChange,
  placeholder = 'Select',
  helper,
  error,
  disabled = false,
  readOnly = false,
  direction = 'down',
  maxVisibleRows = 5,
  showOptionIcons = true,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  accessibilityLabel,
}: {
  label: string;
  /** Adds the `text/accent` asterisk of a required field after the label. */
  required?: boolean;
  value: string | null;
  options: DropdownOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  helper?: string;
  error?: string;
  disabled?: boolean;
  readOnly?: boolean;
  direction?: 'down' | 'up';
  maxVisibleRows?: number;
  /** The selected value keeps its icon even when menu rows are text-only. */
  showOptionIcons?: boolean;
  defaultOpen?: boolean;
  /** Controlled visibility for forms that allow only one open menu. */
  open?: boolean;
  /** Lets a parent raise this field above its siblings while the list is open. */
  onOpenChange?: (open: boolean) => void;
  /** Read by screen readers when the visible label is drawn elsewhere (defaults to `label`). */
  accessibilityLabel?: string;
}) {
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  const open = controlledOpen ?? localOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setLocalOpen(next);
    onOpenChange?.(next);
  };
  const selected = options.find(o => o.value === value);
  const Field = readOnly ? View : Pressable;
  const locked = disabled || readOnly;
  const isOpen = open && !locked;
  const rows = Math.min(options.length, maxVisibleRows);
  const listHeight = u(FIELD_HEIGHT) * rows + space.xs * (rows - 1);

  const list = isOpen && (
    <View
      style={[
        styles.list,
        { maxHeight: listHeight + 2 * space.xs },
        direction === 'up' ? styles.listUp : styles.listDown,
      ]}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.options}
      >
        {options.map(option => {
          const isSelected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="menuitem"
              accessibilityLabel={option.label}
              accessibilityState={{ selected: isSelected }}
              onPress={() => {
                setOpen(false);
                onChange(option.value);
              }}
              style={[styles.row, isSelected && styles.rowSelected]}
            >
              <AppText
                numberOfLines={1}
                style={[styles.text, isSelected && styles.textSelected]}
              >
                {option.label}
              </AppText>
              {showOptionIcons && option.icon && (
                <View style={styles.optionIcon}>
                  <Icon name={option.icon} size={16} color={option.iconColor} />
                </View>
              )}
              <View style={styles.spacer} />
              {isSelected && (
                <Icon name="check" size={20} color={colors.lavenderLight} />
              )}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View style={[styles.root, isOpen && styles.rootOpen]}>
      {!!label && (
        <AppText style={[styles.label, disabled && styles.labelDisabled]}>
          {label}
          {required && <Text style={styles.required}>*</Text>}
        </AppText>
      )}
      <View style={isOpen && styles.fieldLayer}>
        {direction === 'up' && list}
        <Field
          accessible
          accessibilityRole={readOnly ? 'text' : 'button'}
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityValue={{ text: selected?.label ?? placeholder }}
          accessibilityState={
            readOnly ? undefined : { expanded: isOpen, disabled }
          }
          disabled={readOnly ? undefined : disabled}
          hitSlop={{ top: FIELD_SLOP, bottom: FIELD_SLOP }}
          onPress={readOnly ? undefined : () => setOpen(!open)}
          style={[
            styles.field,
            isOpen && styles.fieldOpen,
            !!error && styles.fieldError,
            disabled && styles.fieldDisabled,
          ]}
        >
          <AppText
            numberOfLines={1}
            style={[
              styles.text,
              !selected && styles.placeholder,
              readOnly && styles.textReadOnly,
              disabled && styles.textDisabled,
            ]}
          >
            {selected ? selected.label : placeholder}
          </AppText>
          {selected?.icon && (
            <View style={styles.optionIcon}>
              <Icon name={selected.icon} size={16} color={selected.iconColor} />
            </View>
          )}
          <View style={styles.spacer} />
          {!readOnly && (
            <Icon
              name={isOpen ? 'chevronUp' : 'chevronDown'}
              size={20}
              color={disabled ? colors.white20 : colors.snow}
            />
          )}
        </Field>
        {direction === 'down' && list}
      </View>
      {error ? (
        <AppText style={styles.errorText}>{error}</AppText>
      ) : helper ? (
        <AppText
          variant="B3"
          style={[styles.helper, disabled && styles.disabledHelper]}
        >
          {helper}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignSelf: 'stretch' },
  rootOpen: { zIndex: 10, elevation: 10 },
  /** Figma `Input-Label`: Medium 30 px in a 36 px line, like `TextField`'s. */
  label: {
    fontFamily: fonts.medium,
    fontSize: u(15),
    lineHeight: u(18),
    color: colors.snow,
    marginBottom: space['20'],
  },
  labelDisabled: { color: colors.white30 },
  required: { color: color.text.accent },
  field: {
    height: u(FIELD_HEIGHT),
    borderRadius: u(6),
    paddingHorizontal: u(8),
    gap: u(5),
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.black40,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  fieldLayer: { zIndex: 1 },
  fieldOpen: { borderColor: colors.lavenderLight },
  fieldError: { borderColor: colors.danger },
  fieldDisabled: { backgroundColor: colors.black30 },
  text: {
    fontFamily: fonts.medium,
    fontSize: u(15),
    color: colors.snow,
    flexShrink: 1,
  },
  placeholder: { color: colors.white50 },
  textReadOnly: { color: colors.gray },
  textDisabled: { color: colors.white20 },
  textSelected: { color: colors.lavenderLight },
  optionIcon: { marginLeft: u(4) },
  spacer: { flex: 1 },
  helper: { marginTop: space['10'], color: colors.gray },
  disabledHelper: { color: alpha['gray-30'] },
  errorText: {
    marginTop: space['10'],
    paddingBottom: space.xs,
    fontSize: u(11),
    color: colors.danger,
  },
  list: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 20,
    borderRadius: u(6),
    borderWidth: border.thin,
    borderColor: colors.lavender70,
    backgroundColor: colors.menu,
    // Figma's inset includes the stroke. Adding it twice clips the last option.
    padding: space.xs - border.thin,
  },
  options: { gap: space.xs },
  listDown: { top: u(FIELD_HEIGHT + LIST_GAP), ...elevation.down },
  listUp: { bottom: u(FIELD_HEIGHT + LIST_GAP), ...elevation.up },
  row: {
    height: u(FIELD_HEIGHT),
    borderRadius: u(6),
    paddingHorizontal: u(8),
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowSelected: { backgroundColor: colors.black40 },
});
