import {
  Pressable,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { AppText } from './AppText';
import { Icon, IconName } from './Icon';
import { colors, elevation, space, radius } from './tokens';
import { u } from './scale';

export type MenuItem<K extends string> = {
  key: K;
  label: string;
  /** Leading `Icon/Menu` glyph. */
  icon?: IconName;
  /** The glyph's size in dp; 18.2 (a 36.4 px `Icon/Base`) by default, 16 for the 32 px `Icon/Menu`. */
  iconSize?: number;
  selected?: boolean;
  tint?: string;
  /** Trailing check. */
  check?: boolean;
};

/** Figma `Menu`: the floating context menu (`surface/menu`, `border/menu`, `Elevation/Menu`) made of
 * `Menu/Item` rows. The caller positions it and dismisses it on an outside tap.
 * Figma Menu: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=736-32
 * Figma Menu/Item: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=736-31
 */
export function Menu<K extends string>({
  items,
  onSelect,
  style,
}: {
  items: MenuItem<K>[];
  onSelect: (key: K) => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.menu, style]} accessibilityRole="menu">
      {items.map(item => (
        <Pressable
          key={item.key}
          accessibilityRole="menuitem"
          accessibilityLabel={item.label}
          accessibilityState={{ selected: !!item.selected }}
          onPress={() => onSelect(item.key)}
          style={({ pressed }) => [
            styles.row,
            (item.selected || pressed) && styles.rowSelected,
          ]}
        >
          {({ pressed }) => {
            const tint =
              item.selected || pressed
                ? colors.lavenderLight
                : item.tint ?? colors.snow;
            return (
              <>
                {item.icon && (
                  <View style={styles.iconSlot}>
                    <Icon
                      name={item.icon}
                      size={item.iconSize ?? 18.2}
                      color={tint}
                    />
                  </View>
                )}
                <AppText
                  variant="menuItem"
                  numberOfLines={1}
                  style={[styles.label, { color: tint }]}
                >
                  {item.label}
                </AppText>
                {item.check && <Icon name="check" size={20} color={tint} />}
              </>
            );
          }}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // The node's 160 dp is the least: a longer label (a translation) widens the menu instead of being cut.
  menu: {
    minWidth: u(160),
    alignSelf: 'flex-start',
    padding: space.md,
    gap: space['26'],
    borderRadius: radius.lg,
    borderWidth: u(0.5),
    borderColor: colors.lavender70,
    backgroundColor: colors.menu,
    ...elevation.menu,
  },
  row: {
    height: u(32),
    paddingHorizontal: space.xs,
    gap: space['10'],
    borderRadius: radius.lg,
    flexDirection: 'row',
    alignItems: 'center',
  },
  rowSelected: { backgroundColor: colors.black40 },
  /** The node draws a 36.4 px `Icon/Base` overflowing its 32 px slot. */
  iconSlot: {
    width: u(16),
    height: u(16),
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { flexGrow: 1 },
});
