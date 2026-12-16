import { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { SettingsRow, space, Switch, u } from '@dcl/ui-native';

/** `Settings/Row` with a switch. The group's gap already spaces the rows as Figma does, so the row's
 * own vertical padding is taken back. */
export function ToggleRow({
  label,
  description,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.toggleRow}>
      <SettingsRow
        type={description ? 'SwitchDescription' : 'Switch'}
        label={label}
        description={description}
        disabled={disabled}
        control={
          <Switch
            label={label}
            value={value}
            onChange={onChange}
            disabled={disabled}
          />
        }
      />
    </View>
  );
}

/** Vertical rhythm between the rows of one group. */
export function Group({
  children,
  gap = 30,
  after = 38,
}: {
  children: ReactNode;
  gap?: number;
  /** Space before the next caption. */
  after?: number;
}) {
  return (
    <View style={{ gap: u(gap), marginBottom: u(after) }}>{children}</View>
  );
}

const styles = StyleSheet.create({
  toggleRow: { marginVertical: -space.xs },
});
