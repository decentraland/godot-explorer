import { Linking, StyleSheet, View } from 'react-native';
import { ButtonProfileLink, Chip, u } from '@dcl/ui-native';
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
      {links.map(({ title, url }, index) =>
        onRemove ? (
          <Chip
            key={`${title}:${url}`}
            label={title}
            icon="link"
            onRemove={() => onRemove(index)}
          />
        ) : (
          <ButtonProfileLink
            key={`${title}:${url}`}
            label={title}
            onPress={() => Linking.openURL(url)}
          />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: u(12),
    columnGap: u(13),
  },
});
