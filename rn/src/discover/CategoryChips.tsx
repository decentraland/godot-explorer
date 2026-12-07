import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { AppText, u } from '@dcl/ui-native';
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
            <Shadow {...category.shadow} />
            <Image
              source={category.icon}
              style={
                category.iconSize
                  ? {
                      width: u(category.iconSize),
                      height: u(category.iconSize),
                    }
                  : styles.icon
              }
            />
          </View>
          <AppText variant="Tags" style={styles.label}>
            {t(category.label)}
          </AppText>
        </Pressable>
      ))}
    </ScrollView>
  );
}

// Figma's shadow is a 41 dp disc blurred by σ 7 dp; these stops are that blur's profile out to 34.5 dp.
const BLUR = [
  [0, 0.99],
  [0.29, 0.9],
  [0.435, 0.72],
  [0.594, 0.43],
  [0.725, 0.21],
  [0.87, 0.07],
  [1, 0],
] as const;

function Shadow({ color, opacity }: { color: string; opacity: number }) {
  // Gradient ids are document-wide on web: one per colour.
  const id = `shadow${color.replace(/\W/g, '')}`;
  return (
    <View style={styles.shadow} pointerEvents="none">
      <Svg width="100%" height="100%" viewBox="0 0 138 138">
        <Defs>
          <RadialGradient
            id={id}
            cx="69"
            cy="69"
            r="69"
            gradientUnits="userSpaceOnUse"
          >
            {BLUR.map(([offset, a]) => (
              <Stop
                key={offset}
                offset={offset}
                stopColor={color}
                stopOpacity={a * opacity}
              />
            ))}
          </RadialGradient>
        </Defs>
        <Circle cx="69" cy="69" r="69" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { marginTop: u(30), marginBottom: u(4) },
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
    overflow: 'hidden',
  },
  // Centred 0.3 dp right and 1 dp below the icon's centre, as the frame offsets it.
  shadow: {
    position: 'absolute',
    left: u(30 - 34.5 + 0.3),
    top: u(30 - 34.5 + 1),
    width: u(69),
    height: u(69),
    mixBlendMode: 'multiply',
  },
  icon: { width: u(42), height: u(42) },
  // The frame's label box is the font's own line, not Tags' 18 px.
  label: { lineHeight: u(11) },
  pressed: { opacity: 0.85 },
});
