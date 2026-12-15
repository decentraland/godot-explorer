import { rarityColors } from '@dcl/ui-native';
import type { DiscoverEvent, Place } from './api';
import { mockUrls, mockWorldRealm } from '../core/mock/gates';
import type { Banner, Friend } from './types';

/** `mock:<n>` images draw a deterministic gradient so previews need no network. Titles and names are the
 * Figma frames' sample text, so captures wrap and clip like the frames. */
export const MOCK_DESCRIPTION =
  'Meta Residence Tower - The First Skyscraper with 10 000 NFT Apartments in Decentraland. Own your home in Metaverse. No-code solution, Powerful editor, more than 700+ units of furniture, floors, wallpapers, ceilings. Advanced Access to Apartments. And much more. Join our discord: https://discordzgg/fgwHmvpDwf  Twitter: https://twitter.com/residence_meta';

const EVENT_DESCRIPTION = [
  '🧉 Chiri Storytelling Community 🍕',
  '🛠️ Chiri Builds',
  'Streams to learn how to create 3D Low Poly assets ready for Decentraland. We will cover the full pipeline: Idea, low poly modeling, texturing, colliders, GLB export, and importing into the Creator Hub 💻',
  'Each event will share a different process',
  'Follow 🔮 Impossible Studio in the journey of building all crazy cute ideas in the digital world & lets learn together!',
  '🕓 Agenda',
  '✨ Asset planning & references',
  '✨ Low poly modeling of an Asset',
  '✨ Textures, Colliders & Optimization',
  '✨ Export GLB + Creator Hub import',
  '✨ Builder Q&A',
  'Our community is inclusive, kind, and playful 🌈 everyone is welcome, whether you’re new to building or already creating worlds. Let’s share this process together! 🏡',
].join('\n');

const place = (
  id: string,
  title: string,
  image: number | 'error',
  over: Partial<Place> = {},
): Place => ({
  id,
  title,
  creator: 'Decentraland Foundation',
  image: `mock:${image}`,
  users: 12,
  likeRate: 1,
  location: '0,0',
  realm: mockUrls().mainRealm,
  x: 0,
  y: 0,
  world: false,
  ...over,
});

export const PLACES: Place[] = [
  place('genesis', 'Genesis Plaza', 0, { users: 42, likeRate: 0.91 }),
  place('meta', 'Meta Residence Tower - Apartments in Decentraland', 1, {
    creator: 'Name Creator',
    location: '-12,40',
    x: -12,
    y: 40,
    description: MOCK_DESCRIPTION,
    categories: ['art', 'business', 'social'],
  }),
  place('tower', 'Tower of madness', 2, { creator: 'Lazaro', users: 7 }),
  place('wonder', 'WonderMine Crafting Game DCL SDK7', 3, {
    users: 5,
    likeRate: 0.8,
  }),
  place('dejay', '. dejay Bar & Restaurant', 4, { users: 9 }),
  place('butterfly', 'Butterfly Prawn Farming Game', 5, { users: 3 }),
  place('audio', 'Audio Hot Lab', 6, { users: 2, likeRate: 0.95 }),
  place('exodus', 'Exodus', 7, { users: 1 }),
  place('casai', 'Casai', 8, { users: 4 }),
  place('rousto', 'Casa Rousto', 9, { users: 6 }),
  place('crystal', 'Casa Crystal City', 10, { users: 2 }),
  place('golf', 'GolfCraft mini golf', 11, {
    location: '44,-48',
    x: 44,
    y: -48,
  }),
  place('world', 'Mmmmmmmmmmmmmmm', 12, {
    world: true,
    location: 'mmmmmmmmmmmmmmmm.dcl.eth',
    realm: mockWorldRealm('mmmmmmmmmmmmmmmm.dcl.eth'),
    users: 0,
    likeRate: 1,
  }),
  place('genesis-lite', 'Genesis Plaza', 0, { users: 0, likeRate: 1 }),
  place('bare', 'Fresh parcel', 13, { users: 0, likeRate: null }),
  place('tree', 'The Tree', 15, { users: 8 }),
  place('sample', 'Experience Name two lines example elipsis', 16, {
    users: 3,
  }),
  place('sample2', 'Experience Name two lines example elipsis', 19, {
    users: 3,
  }),
  place('max', 'Experience Name max character', 17, { users: 2 }),
  place('antrom', 'Antrom RPG (Dice Masters) SDK7', 18, { creator: 'Lazaro' }),
  place('mine', 'My place name', 14, {
    creator: 'You',
    users: 0,
    likeRate: null,
  }),
];

export const placeById = (id: string): Place | undefined =>
  PLACES.find(p => p.id === id);

const HOUR = 3_600_000;
export const MOCK_NOW = Date.parse('2026-10-12T15:00:00.000Z');

const event = (
  id: string,
  title: string,
  image: number,
  over: Partial<DiscoverEvent> = {},
): DiscoverEvent => ({
  id,
  title,
  creator: 'Lazaro',
  image: `mock:${image}`,
  live: false,
  trending: false,
  attendees: 14,
  startsAt: MOCK_NOW + 5 * 60_000,
  endsAt: MOCK_NOW + 5 * 60_000 + HOUR,
  recurrence: 'weekly',
  description: EVENT_DESCRIPTION,
  // The frame lists six dates, all Mon, Jan 19 04:10pm to 06:10pm (UTC-3): a Monday after MOCK_NOW.
  schedule: [0, 1, 2, 3, 4, 5].map(() => ({
    start: Date.parse('2032-01-19T19:10:00Z'),
    end: Date.parse('2032-01-19T21:10:00Z'),
  })),
  place: place(`event-${id}`, title, image, {
    location: '-35,-31',
    x: -35,
    y: -31,
    users: 0,
    likeRate: null,
  }),
  ...over,
});

export const EVENTS: DiscoverEvent[] = [
  event('sample', 'Experience Name two lines example elipsis', 21, {
    live: true,
    trending: true,
    startsAt: MOCK_NOW - HOUR,
    endsAt: MOCK_NOW + HOUR,
  }),
  event('crypto', 'CRYPT0M1NOTAUR — THURSDAY TRANSMISSIONS', 16, {
    creator: 'Crypt0M1',
    featured: true,
  }),
  event('chiri', '🛠️ Chiri Builds', 15, {
    live: true,
    trending: true,
    startsAt: MOCK_NOW - HOUR / 2,
    endsAt: MOCK_NOW + HOUR / 2,
    venue: 'DCL Japan Lab beta',
    place: place('event-chiri', 'DCL Japan Lab beta', 15, {
      location: '37,-4',
      x: 37,
      y: -4,
      users: 0,
      likeRate: null,
    }),
  }),
  event('fashion', 'Casa Fashion', 17, {
    creator: 'Hancos',
    trending: true,
    startsAt: MOCK_NOW + 30 * 60_000,
    endsAt: MOCK_NOW + 90 * 60_000,
  }),
  event('she', 'Casa SheFi Salon 💫 💫', 18, {
    creator: 'Msjoedor',
    trending: true,
    recurrence: 'once',
    startsAt: MOCK_NOW + 2 * 24 * HOUR,
    endsAt: MOCK_NOW + 2 * 24 * HOUR + HOUR,
  }),
  event('world-event', 'Experience in a world', 19, {
    live: true,
    place: place('event-world', 'Experience in a world', 19, {
      world: true,
      location: 'aaaaaaaaaaaaaaaa.dcl.eth',
      realm: mockWorldRealm('aaaaaaaaaaaaaaaa.dcl.eth'),
      users: 0,
      likeRate: null,
    }),
  }),
  event('nowhere', 'Weekly meetup', 20, {
    place: place('event-nowhere', 'Weekly meetup', 20, {
      location: '',
      users: 0,
      likeRate: null,
    }),
  }),
];

export const eventById = (id: string) => EVENTS.find(e => e.id === id);

const FRIEND_COLORS = [
  rarityColors.mythic.light,
  rarityColors.unique.light,
  rarityColors.exotic.light,
  rarityColors.epic.light,
  rarityColors.uncommon.light,
];
export const FRIENDS: Friend[] = [
  'User p name',
  'Username',
  'Username',
  'Ana',
  'Beto',
].map((name, i) => ({
  address: `0x${i}`,
  name,
  tag: i === 0 ? '#1234' : undefined,
  color: FRIEND_COLORS[i],
  place: i < 3 ? placeById('max')! : PLACES[i % 3],
}));

export const BANNERS: Banner[] = [
  {
    id: 'b1',
    image: 'mock:0',
    title: 'Experience Name 2 lines example elipsis name',
    place: PLACES[0],
    cta: 'arrow',
  },
  { id: 'b2', image: 'mock:2', title: '', place: PLACES[2], cta: 'button' },
  {
    id: 'b3',
    image: 'mock:1',
    title: 'Meta Residence Tower',
    place: PLACES[1],
    cta: 'arrow',
  },
];

export const SUGGESTION_WORDS = [
  'Caos',
  'Casa',
  'Casas',
  'Casa Azul',
  'Casa Py',
  'Casa Rousto',
  'Casa Sur',
  'Casa True',
  'Casa Z',
  'Casa Zombie',
];
