import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AppText, colors, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { CATEGORIES, seasonCategory } from './catalog';
import { useSeasonalSkin } from './seasonalSkin';
import type { Category } from './types';

/** Row of category tiles (3D icon on a flat colour with an inset glow) that open the category page. */
export function CategoryChips({
  onOpen,
}: {
  onOpen: (category: Category) => void;
}) {
  const season = seasonCategory(useSeasonalSkin()?.key);
  const categories = season ? [season, ...CATEGORIES] : CATEGORIES;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[
        styles.row,
        season ? styles.gapSeason : styles.gap,
      ]}
      style={styles.scroll}
    >
      {categories.map(category => (
        <Pressable
          key={category.id}
          accessibilityRole="button"
          accessibilityLabel={t(category.label)}
          onPress={() => onOpen(category)}
          style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
        >
          <View
            style={[
              styles.tile,
              {
                backgroundColor: category.color,
                boxShadow: [
                  {
                    inset: true,
                    offsetX: 0,
                    offsetY: 0,
                    blurRadius: u(4),
                    spreadDistance: u(1),
                    color: category.glow,
                  },
                ],
              },
            ]}
          >
            <Image source={category.icon} style={styles.icon} />
          </View>
          <AppText variant="label" style={styles.label}>
            {t(category.label)}
          </AppText>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { marginTop: u(30), marginBottom: u(5.5) },
  row: { paddingHorizontal: u(24) },
  gap: { gap: u(24) },
  gapSeason: { gap: u(19) },
  chip: { width: u(60), alignItems: 'center', gap: u(4) },
  tile: {
    width: u(60),
    height: u(60),
    borderRadius: u(7),
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: { width: u(42), height: u(42) },
  label: {
    fontSize: u(9),
    fontFamily: 'Inter-SemiBold',
    color: colors.snow,
  },
  pressed: { opacity: 0.85 },
});
