import { Linking, StyleSheet, View } from 'react-native';
import { ButtonProfileLink, space } from '@dcl/ui-native';
import type { ProfileLink } from './types';

/** Wrapping link chips; tapping opens the URL, `onRemove` adds the delete X (Edit Profile). */
export function LinkChips({
  links,
  onRemove,
}: {
  links: ProfileLink[];
  onRemove?: (index: number) => void;
}) {
  return (
    <View style={styles.wrap}>
      {links.map(({ title, url }, index) => (
        <ButtonProfileLink
          key={`${title}:${url}`}
          label={title}
          onPress={onRemove ? undefined : () => Linking.openURL(url)}
          onRemove={onRemove ? () => onRemove(index) : undefined}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.lg,
  },
});
