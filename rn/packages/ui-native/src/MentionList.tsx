import { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { NameChat } from './NameChat';
import { alpha, color, elevation, radius, space } from './tokens';

type Mention = Omit<ComponentProps<typeof NameChat>, 'size'>;

/** The names suggested above the chat input while typing `@`, one `NameChat` per row; the
 * `selected` row is the one Enter would pick. `big` goes with the vertical chat. Width comes from
 * the container.
 * Figma Chat/MentionList: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1246-212
 */
export function MentionList({
  items,
  onSelect,
  selected,
  size = 'small',
}: {
  items: Mention[];
  onSelect: (index: number) => void;
  /** Index of the highlighted row. */
  selected?: number;
  size?: 'small' | 'big';
}) {
  return (
    <View style={styles.list}>
      {items.map((item, index) => (
        <Pressable
          key={`${item.name}${item.tag ?? ''}`}
          accessibilityRole="button"
          accessibilityLabel={`${item.name}${item.tag ?? ''}`}
          accessibilityState={{ selected: index === selected }}
          onPress={() => onSelect(index)}
          style={[styles.item, index === selected && styles.selected]}
        >
          <NameChat {...item} size={size} />
        </Pressable>
      ))}
    </View>
  );
}

// `_Chat/MentionItem` in Figma: the row is internal to the list.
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
});
