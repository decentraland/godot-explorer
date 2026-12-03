import { ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Header, u } from '@dcl/ui-native';

/** The DS `Header` under the status bar, at the Discover frames' top offset. */
export function DiscoverHeader({
  rails = false,
  ...props
}: ComponentProps<typeof Header> & {
  /** Results rails sit closer to the SearchOpen field than the Header's bottom padding. */
  rails?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const top = props.search ? u(45) : props.onBack ? u(40.5) : u(43.5);
  return (
    <View
      style={[
        // Header pads its own u(20) on top, which the frame offsets already include.
        { paddingTop: Math.max(insets.top + u(6), top) - u(20) },
        rails && styles.rails,
      ]}
    >
      <Header {...props} />
    </View>
  );
}

const styles = StyleSheet.create({ rails: { marginBottom: -u(6) } });
