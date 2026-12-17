import { categoryGlow, colors, rarityColors } from '@dcl/ui-native';
import type { DiscoverEvent, Place } from './api';
import type { SeasonalSkin } from '../core/native';
import { t } from '../i18n';
import type { Category, Friend } from './types';

const places = new Map<string, Place>();
const events = new Map<string, DiscoverEvent>();
const friends = new Map<string, Friend>();
// Events the player set a reminder on this session: the events service answers it only to a signed
// request, so a reopened sheet reads it from here.
const reminded = new Set<string>();

/** Items any list has shown, so a sheet opened from a card resolves without another fetch. */
export function remember(items: {
  places?: Place[];
  events?: DiscoverEvent[];
  friends?: Friend[];
}) {
  items.places?.forEach(place => places.set(place.id, place));
  items.events?.forEach(event => {
    events.set(event.id, event);
    places.set(event.place.id, event.place);
  });
  items.friends?.forEach(friend => friends.set(friend.address, friend));
}

export const recallPlace = (id: string) => places.get(id);
export const recallEvent = (id: string) => events.get(id);
export const recallFriend = (address: string) => friends.get(address);

export const isReminded = (id: string) => reminded.has(id);
export function setReminded(id: string, on: boolean) {
  if (on) {
    reminded.add(id);
  } else {
    reminded.delete(id);
  }
}

export function forgetAll() {
  reminded.clear();
  places.clear();
  events.clear();
  friends.clear();
}

export const CATEGORIES: Category[] = [
  {
    id: 'game',
    label: 'CATEGORY_GAME',
    title: 'CATEGORY_GAME_TITLE',
    icon: require('../assets/categories/game.png'),
    color: rarityColors.epic.dark,
    glow: categoryGlow.game,
    shadow: { color: rarityColors.epic.dark, opacity: 0.8 },
  },
  {
    id: 'social',
    label: 'CATEGORY_SOCIAL',
    title: 'CATEGORY_SOCIAL_TITLE',
    icon: require('../assets/categories/social.png'),
    color: rarityColors.legendary.dark,
    glow: categoryGlow.social,
    shadow: { color: colors.purple350, opacity: 0.7 },
    iconSize: 44,
  },
  {
    id: 'music',
    label: 'CATEGORY_MUSIC',
    title: 'CATEGORY_MUSIC_TITLE',
    icon: require('../assets/categories/music.png'),
    color: colors.lavender,
    glow: categoryGlow.music,
    shadow: { color: colors.magenta, opacity: 0.8 },
  },
  {
    id: 'art',
    label: 'CATEGORY_ART',
    title: 'CATEGORY_ART_TITLE',
    icon: require('../assets/categories/art.png'),
    color: colors.yellow,
    glow: categoryGlow.art,
    shadow: { color: colors.orange, opacity: 0.6 },
  },
];

/** Season tiles' ids: the prefix plus the season key. */
export const SEASON_CATEGORY_PREFIX = 'season:';
/** The tag of the active season's places, whatever its key: the banners swap to it too. */
export const SEASON_TAG = 'season';

/** The active season's tile, first in the row: `name` comes from the season's names file (the key
 * when it has none); the icon is hosted next to the season's other assets. */
export const seasonCategory = (
  skin: SeasonalSkin | undefined,
  name: string = skin?.key ?? '',
): Category | undefined =>
  skin
    ? {
        id: `${SEASON_CATEGORY_PREFIX}${skin.key}`,
        name,
        icon: { uri: skin.categoryIconUrl },
        color: colors.purple350,
        glow: categoryGlow.season,
        shadow: { color: colors.purple350, opacity: 0.6 },
      }
    : undefined;

export const categoryLabel = (category: Category): string =>
  category.name ?? t(category.label);
export const categoryTitle = (category: Category): string =>
  category.name ?? t(category.title);
