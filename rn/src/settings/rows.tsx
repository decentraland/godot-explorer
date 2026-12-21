import { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  AppText,
  colors,
  fonts,
  SettingsRow,
  space,
  Switch,
  u,
} from '@dcl/ui-native';
import { useSplitLayout } from './format';

const CAPTION_GAP = 22;

/** Lavender caps caption over a 1px divider that starts every group. */
export function SectionCaption({
  title,
  gap = CAPTION_GAP,
}: {
  title: string;
  /** Space under the divider in dp; link rows sit closer than switches and sliders. */
  gap?: number;
}) {
  const split = useSplitLayout();
  return (
    <View style={{ marginBottom: u(gap) }}>
      <AppText
        variant="label"
        style={[styles.captionText, split && styles.compactCaption]}
      >
        {title}
      </AppText>
      <View style={styles.divider} />
    </View>
  );
}

/** `Settings/Row` with a switch. The group's gap already spaces the rows as Figma does, so the row's
 * own vertical padding is taken back. */
export function ToggleRow({
  label,
  description,
  value,
  onChange,
  disabled = false,
  dimmed = disabled,
}: {
  label: string;
  description?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  dimmed?: boolean;
}) {
  return (
    <View style={styles.toggleRow}>
      <SettingsRow
        type={description ? 'SwitchDescription' : 'Switch'}
        label={label}
        description={description}
        disabled={dimmed}
        control={
          <Switch
            label={label}
            value={value}
            onChange={onChange}
            disabled={disabled}
            dimmed={dimmed}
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
  raised = false,
}: {
  children: ReactNode;
  gap?: number;
  /** Space before the next caption. */
  after?: number;
  /** A dropdown's own zIndex cannot lift it above the next group's caption. */
  raised?: boolean;
}) {
  return (
    <View
      style={[{ gap: u(gap), marginBottom: u(after) }, raised && styles.raised]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  raised: { zIndex: 1 },
  captionText: {
    color: colors.lavenderLight,
    fontFamily: fonts.bold,
    fontSize: u(13),
    lineHeight: u(15.5),
    paddingBottom: space.xs,
  },
  compactCaption: {
    fontSize: u(11),
    lineHeight: u(13.5),
    paddingBottom: space['2xs'],
  },
  divider: { height: 1, backgroundColor: colors.lavenderLight },
  toggleRow: { marginVertical: -space.xs },
});
