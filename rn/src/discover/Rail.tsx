import { SIDE } from './gutter';
import { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { AppText, colors, u, space } from '@dcl/ui-native';
import { Carousel } from './Carousel';

export function SectionTitle({
  title,
  count,
}: {
  title: string;
  count?: number;
}) {
  return (
    <AppText variant="H3" style={styles.title}>
      {title}
      {count !== undefined ? (
        <AppText variant="H3" style={styles.count}>
          {` ${count}`}
        </AppText>
      ) : null}
    </AppText>
  );
}

/** The portrait Discover rail: a title with an optional count over the shared `Carousel`. */
export function Rail<T>({
  title,
  count,
  ...carousel
}: {
  title: string;
  count?: boolean;
} & Omit<
  ComponentProps<typeof Carousel<T>>,
  'renderHeader' | 'style' | 'contentStyle'
>) {
  return (
    <Carousel<T>
      {...carousel}
      renderHeader={items => (
        <SectionTitle title={title} count={count ? items : undefined} />
      )}
      style={styles.section}
      contentStyle={styles.rail}
    />
  );
}

const styles = StyleSheet.create({
  section: { marginTop: space['40'] },
  title: {
    color: colors.pearl,
    lineHeight: u(20),
    paddingHorizontal: space['2xl'] + u(SIDE),
    marginBottom: space['20'],
  },
  count: { color: colors.lavenderLight },
  rail: { paddingHorizontal: space['2xl'] + u(SIDE) },
});
