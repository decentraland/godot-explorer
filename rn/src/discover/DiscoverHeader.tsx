import { ComponentProps } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Header, u } from '@dcl/ui-native';
import { SIDE } from './gutter';

// The title header last laid out: opening the search field in its place keeps that height, so the
// content under it does not jump.
let titleHeight: number | undefined;

/** The DS `Header` under the status bar, at the Discover frames' top offset. */
export function DiscoverHeader({
  rails = false,
  ...props
}: ComponentProps<typeof Header> & {
  /** Results rails sit closer to the SearchOpen field than the Header's bottom padding. */
  rails?: boolean;
}) {
  const insets = useSafeAreaInsets();
  // With or without the back chevron the row sits where Discover's does (Figma draws the back
  // variant 4 dp higher); the search field keeps its own.
  const top = props.search ? u(45) : u(46);
  return (
    <View
      onLayout={event => {
        if (!props.search) {
          titleHeight = event.nativeEvent.layout.height;
        }
      }}
      style={[
        // Header pads its own u(20) on top, which the frame offsets already include.
        {
          paddingTop: Math.max(insets.top + u(6), top) - u(20),
          paddingHorizontal: u(SIDE),
        },
        props.search &&
          titleHeight !== undefined && [styles.keep, { height: titleHeight }],
        rails && styles.rails,
      ]}
    >
      <Header
        {...props}
        search={
          props.search && {
            ...props.search,
            onClose: () => {
              Keyboard.dismiss();
              props.search?.onClose();
            },
          }
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  rails: { marginBottom: -u(6) },
  keep: { justifyContent: 'flex-end' },
});
