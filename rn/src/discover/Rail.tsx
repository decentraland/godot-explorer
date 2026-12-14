import { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { u, space } from '@dcl/ui-native';
import { Carousel } from './Carousel';
import { SIDE } from './gutter';

const INSET = space['2xl'] + u(SIDE);

/** The portrait Discover rail: the shared `Carousel` with the column's margins. */
export function Rail<T>(
  props: Omit<
    ComponentProps<typeof Carousel<T>>,
    'style' | 'inset' | 'titleVariant'
  >,
) {
  return (
    <Carousel<T>
      {...props}
      style={styles.section}
      inset={{ start: INSET, end: INSET }}
    />
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space['40'] },
});
