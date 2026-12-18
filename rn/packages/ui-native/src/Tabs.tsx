import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Badge } from './Badge';
import { Icon, IconName } from './Icon';
import { PressableBase } from './internal/PressableBase';
import { NotificationBadge } from './NotificationBadge';
import { colors, radius, space } from './tokens';
import { u } from './scale';

export type TabItem<K extends string> = {
  key: K;
  label: string;
  /** `true` is Figma's `Notification` dot at the top right; a number is an inline count pill. */
  badge?: boolean | number;
  /** An `Icon/Settings` glyph before the label. */
  icon?: IconName;
  /** Figma `Count`: the number after the label, same size in Regular (e.g. NEARBY 10). */
  count?: number;
};

/** Figma `Tab/Underline`: uppercase label, Snow + 6px Ruby underline when selected, Gray otherwise.
 * Each tab hugs its label.
 * Figma Tab/Underline: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=618-130
 */
export function Tabs<K extends string>({
  items,
  active,
  onChange,
  gap,
  labelSize,
}: {
  items: TabItem<K>[];
  active: K;
  onChange: (key: K) => void;
  /** Fixed space between tabs instead of spreading them across the row. */
  gap?: number;
  /** Label font size in dp (default 14). */
  labelSize?: number;
}) {
  return (
    <View
      style={[styles.row, gap !== undefined && [styles.hug, { gap: u(gap) }]]}
    >
      {items.map(item => {
        const selected = item.key === active;
        const color = selected ? colors.snow : colors.gray;
        return (
          <PressableBase
            key={item.key}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected }}
            onPress={() => onChange(item.key)}
            style={pressed => [styles.tab, pressed && styles.pressed]}
          >
            {item.icon && <Icon name={item.icon} size={16} color={color} />}
            <AppText
              variant="tab"
              style={[
                { color },
                // An explicit line keeps Android's font padding out of the baseline.
                { lineHeight: u((labelSize ?? 14) * 1.2) },
                labelSize !== undefined && { fontSize: u(labelSize) },
              ]}
            >
              {item.label}
            </AppText>
            {item.count !== undefined && (
              <AppText
                variant="Tab/Count"
                style={[
                  { color },
                  labelSize !== undefined && { fontSize: u(labelSize) },
                ]}
              >
                {item.count}
              </AppText>
            )}
            {typeof item.badge === 'number' && (
              <View style={styles.count}>
                <Badge count={item.badge} />
              </View>
            )}
            {item.badge === true && <NotificationBadge style={styles.dot} />}
            {selected && <View style={styles.underline} />}
          </PressableBase>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  hug: { justifyContent: 'flex-start' },
  tab: {
    paddingBottom: space.md,
    paddingHorizontal: space['3xs'],
    gap: space['3xs'],
    flexDirection: 'row',
    alignItems: 'center',
  },
  pressed: { opacity: 0.7 },
  count: { marginLeft: space['3xs'] },
  dot: {
    position: 'absolute',
    top: -u(0.5),
    right: -u(3),
    width: u(8),
    height: u(8),
    borderRadius: radius.sm,
  },
  underline: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: u(3),
    backgroundColor: colors.ruby,
  },
});
