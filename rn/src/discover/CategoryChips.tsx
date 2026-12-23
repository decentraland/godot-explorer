import { SIDE } from './gutter';
import { useEffect, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { AppText, space, u, useRemoteImage } from '@dcl/ui-native';
import { CATEGORIES, categoryLabel, seasonCategory } from './catalog';
import { getLocale } from '../i18n';
import { seasonName, useSeasonalSkin, useSeasonNames } from './seasonalSkin';
import { useApi } from './ApiContext';
import type { Category } from './types';

/** Row of category tiles (3D icon on a flat colour with an inset glow) that open the category page. */
export function CategoryChips({
  onOpen,
  reset,
}: {
  onOpen: (category: Category) => void;
  /** When it changes the row goes back to its first tile. */
  reset?: number;
}) {
  const scroller = useRef<ScrollView>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ x: 0, animated: false });
  }, [reset]);
  const skin = useSeasonalSkin();
  const names = useSeasonNames(skin?.categoryNamesUrl);
  const tile = seasonCategory(
    skin,
    skin && seasonName(skin.key, names, getLocale()),
  );
  const season = useHasPlaces(tile?.id) ? tile : undefined;
  const categories = season ? [season, ...CATEGORIES] : CATEGORIES;
  return (
    <ScrollView
      ref={scroller}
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
          accessibilityLabel={categoryLabel(category)}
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
            <TileIcon category={category} />
          </View>
          <AppText variant="Tags" style={styles.label}>
            {categoryLabel(category)}
          </AppText>
        </Pressable>
      ))}
    </ScrollView>
  );
}

// Per season, once per app run: the answer does not change while Discover is open and closed.
const hasPlaces = new Map<string, boolean>();

/** Whether the category's page has anything to list: the season tile stays hidden until it does. */
function useHasPlaces(categoryId: string | undefined): boolean {
  const api = useApi();
  const [found, setFound] = useState(
    categoryId ? hasPlaces.get(categoryId) ?? false : false,
  );
  useEffect(() => {
    if (!categoryId) {
      setFound(false);
      return;
    }
    const known = hasPlaces.get(categoryId);
    if (known !== undefined) {
      setFound(known);
      return;
    }
    let live = true;
    api
      .categoryPlaces(categoryId, 0)
      .then(page => {
        hasPlaces.set(categoryId, page.items.length > 0);
        if (live) {
          setFound(page.items.length > 0);
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, categoryId]);
  return found;
}

/** The tile's icon; a season tile whose hosted icon is missing or fails shows its name's initial. */
function TileIcon({ category }: { category: Category }) {
  const { icon } = category;
  const style = category.iconSize
    ? { width: u(category.iconSize), height: u(category.iconSize) }
    : styles.icon;
  const hosted =
    typeof icon === 'object' && !Array.isArray(icon) ? icon.uri : undefined;
  const picture = useRemoteImage({ uri: hosted, style });
  if (!hosted) {
    return <Image source={icon} style={style} />;
  }
  if (picture.status === 'failed' && category.name) {
    return (
      <AppText variant="heading" style={styles.initial}>
        {[...category.name][0]?.toUpperCase()}
      </AppText>
    );
  }
  return picture.image;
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
  // Gradient ids are document-wide on web: one per colour and opacity.
  const id = `shadow${color.replace(/\W/g, '')}${String(opacity).replace(
    '.',
    '',
  )}`;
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
  scroll: { marginTop: space['60'], marginBottom: space.xs },
  row: { paddingHorizontal: space['2xl'] + u(SIDE), flexGrow: 1 },
  // Four tiles share the width between the margins; with the season tile the row scrolls and
  // keeps Figma's `space/xl` between tiles.
  gap: { justifyContent: 'space-between', gap: space['2xl'] },
  gapSeason: { gap: space.xl },
  chip: { width: u(60), alignItems: 'center', gap: space.xs },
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
  initial: { textAlign: 'center' },
  // The frame's label box is the font's own line, not Tags' 18 px.
  label: { lineHeight: u(11) },
  pressed: { opacity: 0.85 },
});
