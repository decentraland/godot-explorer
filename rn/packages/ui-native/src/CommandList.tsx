import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { alpha, color, elevation, radius, space } from './tokens';

/** The chat commands suggested above the chat input while typing `/`, one per row; the `selected`
 * row is the one Enter would pick. `big` goes with the vertical chat. Width comes from the container.
 * Figma Chat/CommandList: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1495-3151
 */
export function CommandList({
  items,
  onSelect,
  selected,
  size = 'small',
}: {
  /** The commands as typed, e.g. `/goto`. */
  items: string[];
  onSelect: (index: number) => void;
  /** Index of the highlighted row. */
  selected?: number;
  size?: 'small' | 'big';
}) {
  return (
    <View style={styles.list}>
      {items.map((item, index) => (
        <Pressable
          key={item}
          accessibilityRole="button"
          accessibilityLabel={item}
          accessibilityState={{ selected: index === selected }}
          onPress={() => onSelect(index)}
          style={[styles.item, index === selected && styles.selected]}
        >
          <AppText
            variant={size === 'big' ? 'NameChat/Big' : 'Badge/Date'}
            style={styles.command}
          >
            {item}
          </AppText>
        </Pressable>
      ))}
    </View>
  );
}

// `_Chat/CommandItem` in Figma: the row is internal to the list.
const styles = StyleSheet.create({
  list: {
    alignSelf: 'stretch',
    padding: space.sm,
    gap: space.sm,
    borderTopLeftRadius: radius.sm,
    borderTopRightRadius: radius.sm,
    backgroundColor: color.surface.menu,
    ...elevation.up,
  },
  item: {
    paddingVertical: space.sm,
    paddingHorizontal: space.xs,
    borderRadius: radius.xs,
  },
  selected: { backgroundColor: alpha['black-40'] },
  command: { color: color.text.primary },
});
