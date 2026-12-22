import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { AppText } from './AppText';
import { IconButton } from './IconButton';
import { space } from './tokens';
import { u } from './scale';

/** The title of a place, event or friend sheet, with the place's favourite heart after it (Figma
 * "Name - Fav": the title and an `Icon/Base` Fav 9 dp after it, centred on the title). Figma draws it
 * in the Discover sheets, not as a component. `onHeight` reports the title's laid-out height, which
 * the sheets read to know how many lines it took.
 */
export function SheetTitle({
  title,
  numberOfLines,
  onHeight,
  favorite,
  style,
}: {
  title: string;
  numberOfLines?: number;
  onHeight?: (height: number) => void;
  favorite?: { on: boolean; label: string; onPress: () => void };
  style?: StyleProp<ViewStyle>;
}) {
  const text = (
    <View
      style={favorite ? styles.text : style}
      onLayout={onHeight && (e => onHeight(e.nativeEvent.layout.height))}
    >
      <AppText
        variant="title"
        numberOfLines={numberOfLines}
        style={styles.title}
      >
        {title}
      </AppText>
    </View>
  );
  if (!favorite) {
    return text;
  }
  return (
    <View style={[styles.row, style]}>
      {text}
      <IconButton
        icon={favorite.on ? 'favFilled' : 'fav'}
        size={36}
        background={false}
        selected={favorite.on}
        popOnSelect
        accessibilityLabel={favorite.label}
        onPress={favorite.onPress}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space['18'] },
  text: { flex: 1 },
  // The frame's line, so an emoji in the title does not make it taller.
  title: { lineHeight: u(25.5) },
});
