import { categoryGlow, colors, rarityColors } from '@dcl/ui-native';
import type { DiscoverEvent, Place } from './api';
import type { Category, Friend } from './types';

const places = new Map<string, Place>();
const events = new Map<string, DiscoverEvent>();
const friends = new Map<string, Friend>();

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

export function forgetAll() {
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

/** The id of the season's tile: its page lists the places tagged `season`. */
export const SEASON_CATEGORY_ID = 'season';

const SEASON_CATEGORIES: Record<string, Category> = {
  halloween: {
    id: SEASON_CATEGORY_ID,
    label: 'CATEGORY_HALLOWEEN',
    title: 'CATEGORY_HALLOWEEN_TITLE',
    icon: require('../assets/categories/halloween.png'),
    color: colors.purple350,
    glow: categoryGlow.season,
    shadow: { color: colors.purple350, opacity: 0.6 },
  },
};

/** The season's tile, first in the row; none when no season is active or it has no tile. */
export const seasonCategory = (key: string | undefined) =>
  key ? SEASON_CATEGORIES[key] : undefined;
