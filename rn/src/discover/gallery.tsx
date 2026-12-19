import '../hud/gallery';
import { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { NavProvider } from '../app/NavProvider';
import { BottomNav, u } from '@dcl/ui-native';
import {
  getPreview,
  registerAlias,
  registerPreview,
} from '../gallery/registry';
import { GodotPlaceholder } from '../godot/GodotPlaceholder';
import { PlaceDetail } from './types';
import { ApiProvider } from './ApiContext';
import { CATEGORIES } from './catalog';
import { DiscoverScreen } from './DiscoverScreen';
import { EventSheet } from './EventSheet';
import { FriendSheet } from './FriendSheet';
import { ID } from './galleryIds';
import { createMockApi, MockOptions } from './mockApi';
import { EVENTS, FRIENDS, MOCK_NOW, PLACES, placeById } from './mockData';
import { PlaceSheet } from './PlaceSheet';
import type { SearchState } from './search';
import { behindSheet, SheetSnap } from './SheetShell';
import { StoryScreen } from './StoryScreen';
import type { VoteState } from './types';
import type { Place } from './api';

const noop = () => {};
const place = (id: string): Place => placeById(id)!;
// The frames draw one Jump back in card, or two with the same text in the all-rails and season frames.
const PLAYED = [place('sample')];
const PLAYED_TWO = [place('sample'), place('sample2')];
// The frames' NavBar is 180 px: 154 of bar plus the home-indicator area a phone adds as its inset.
const nav = <BottomNav active="explore" bottomInset={u(13)} onChange={noop} />;
const styles = StyleSheet.create({
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});

function Frame({
  options,
  children,
}: {
  options?: MockOptions;
  children: ReactNode;
}) {
  return (
    <ApiProvider api={createMockApi(options)}>
      <NavProvider>{children}</NavProvider>
    </ApiProvider>
  );
}

function entry(title: string, render: () => ReactNode, settleMs = 1500) {
  return {
    title,
    orientation: 'portrait' as const,
    render: () => <>{render()}</>,
    settleMs,
  };
}

/** One preview registered under every manifest seq that shows the same state. */
function reg(
  seqs: number[],
  title: string,
  render: () => ReactNode,
  settleMs?: number,
) {
  seqs.forEach(seq => registerPreview(ID[seq], entry(title, render, settleMs)));
}

const home = (
  props: Partial<Parameters<typeof DiscoverScreen>[0]> = {},
  options?: MockOptions,
) => (
  <Frame options={options}>
    <DiscoverScreen
      footer={nav}
      onJumpIn={noop}
      played={PLAYED}
      now={MOCK_NOW}
      {...props}
    />
  </Frame>
);

reg([16, 44, 50, 61, 65, 72, 74, 83, 87, 95], 'Discover home', () => home());
reg([99], 'Discover home, two Jump back in cards', () =>
  home({ played: PLAYED_TWO }),
);
// The whole scroll at once: without the nav, so the last rail (under the frame's translucent nav) shows.
reg([98], 'Discover home, every rail', () =>
  home(
    { footer: undefined, played: PLAYED_TWO },
    { gameJam: true, friendNames: ['Username', 'Username', 'Username'] },
  ),
);
reg([17, 78], 'Discover pushed', () =>
  home({ footer: undefined, onBack: noop }),
);
reg([77], 'Discover pushed, loading', () =>
  home({ footer: undefined, onBack: noop }, { hang: true }),
);
// First entry into the app: no explorer to go back to, so no back arrow.
reg([85], 'Discover loading, first entry', () =>
  home({ footer: undefined }, { hang: true }),
);
// The frames' old order (Friends, then Events): without New in Decentraland between them.
reg([71], 'Discover with broken images', () =>
  home({}, { imageFail: true, empty: ['new'] }),
);
reg([73], 'Discover rail loading more', () =>
  home({}, { empty: ['new'], moreRails: ['favorites'], hangMore: true }),
);
reg(
  [75],
  'Discover scrolled, My Places loading',
  // Without Events, a place rail sits above Favorites as the frame's Most Active does.
  () => home({}, { hang: ['mine'], fail: ['events'] }),
  2500,
);
reg([86], 'Connection lost', () =>
  home({}, { fail: ['banners', 'events', 'places'] }),
);
reg([92], 'Discover, second banner', () => home({ bannerIndex: 1 }));
reg([363], 'Discover, guest account', () => home({}, { guest: true }));

const sheetOverHome = (sheet: ReactNode) => (
  <>
    <View style={[StyleSheet.absoluteFill, behindSheet]}>{home()}</View>
    {sheet}
  </>
);

const placeSheet = (
  id: string,
  over: {
    initial?: SheetSnap;
    favorite?: boolean;
    vote?: VoteState;
    downloadMb?: number | null;
    place?: Partial<Place>;
  } = {},
) => {
  const detail: PlaceDetail = {
    place: { ...place(id), ...over.place },
    favorite: over.favorite ?? false,
    vote: over.vote ?? null,
    downloadMb: over.downloadMb ?? null,
  };
  return sheetOverHome(
    <PlaceSheet
      detail={detail}
      initial={over.initial}
      onClose={noop}
      onJumpIn={noop}
      onShare={noop}
      onFavorite={noop}
      onVote={noop}
    />,
  );
};
const expanded = { initial: 'expanded' as const };

reg([19], 'Place sheet, collapsed', () =>
  placeSheet('meta', { downloadMb: 120 }),
);
reg([20], 'Place sheet, expanded', () => placeSheet('meta', expanded));
reg([21], 'Place sheet, expanded favorite', () =>
  placeSheet('meta', { ...expanded, favorite: true }),
);
reg([23], 'Place sheet, expanded liked', () =>
  placeSheet('meta', { ...expanded, favorite: true, vote: 'like' }),
);
reg([24], 'Place sheet, expanded disliked', () =>
  placeSheet('meta', { ...expanded, favorite: true, vote: 'dislike' }),
);
// These frames show Meta Residence by Name Creator with its download warning; only the stats differ.
reg([26], 'Place sheet, location and likes', () =>
  placeSheet('meta', { downloadMb: 120, place: { users: 0 } }),
);
reg([27], 'World sheet, name and likes', () =>
  placeSheet('world', {
    downloadMb: 120,
    place: { title: place('meta').title, creator: 'Name Creator' },
  }),
);
reg([31], 'Place sheet, favorite', () =>
  placeSheet('meta', { favorite: true, downloadMb: 120 }),
);
reg([33], 'Place sheet, liked', () =>
  placeSheet('meta', { vote: 'like', downloadMb: 120 }),
);
reg([34], 'Place sheet, disliked', () =>
  placeSheet('meta', { vote: 'dislike', downloadMb: 120 }),
);
reg([35], 'Place sheet, location only', () =>
  placeSheet('meta', {
    downloadMb: 120,
    place: { users: 0, likeRate: null },
  }),
);
reg([82], 'Place sheet with download warning', () =>
  placeSheet('meta', { downloadMb: 120 }),
);
reg([88], 'Place sheet over banners', () =>
  placeSheet('meta', { downloadMb: 120 }),
);
reg([89], 'Place sheet, loading', () =>
  sheetOverHome(
    <PlaceSheet
      detail={null}
      onClose={noop}
      onJumpIn={noop}
      onShare={noop}
      onFavorite={noop}
      onVote={noop}
    />,
  ),
);

const eventSheet = (
  id: string,
  over: {
    initial?: SheetSnap;
    reminder?: boolean;
    downloadMb?: number;
    patch?: Partial<(typeof EVENTS)[0]>;
  } = {},
) => {
  const event = { ...EVENTS.find(e => e.id === id)!, ...over.patch };
  return sheetOverHome(
    <EventSheet
      event={event}
      reminder={over.reminder ?? false}
      downloadMb={over.downloadMb}
      now={MOCK_NOW}
      initial={over.initial}
      onClose={noop}
      onJumpIn={noop}
      onReminder={noop}
    />,
  );
};

const CHIRI_PLACE = EVENTS.find(e => e.id === 'chiri')!.place!;
// The collapsed event frames: Chiri Builds starting in 5 minutes, featured, date and duration only.
const SOON = {
  live: false,
  trending: false,
  featured: true,
  startsAt: MOCK_NOW + 5 * 60_000,
  endsAt: MOCK_NOW + 5 * 60_000 + 3_600_000,
};
reg([81], 'Event sheet, live, download warning', () =>
  eventSheet('chiri', { downloadMb: 120 }),
);
reg([38], 'Event sheet, starting soon', () =>
  eventSheet('chiri', {
    patch: { ...SOON, place: { ...CHIRI_PLACE, location: '' } },
  }),
);
reg([39], 'Event sheet, expanded', () => eventSheet('chiri', expanded));
reg([41], 'Event sheet, in a world', () =>
  eventSheet('world-event', {
    patch: {
      ...SOON,
      title: '🛠️ Chiri Builds',
      creator: 'Lazaro',
      place: { ...CHIRI_PLACE, location: '' },
    },
  }),
);
reg([45], 'Event sheet, reminder off', () =>
  eventSheet('chiri', {
    patch: { ...SOON, place: { ...CHIRI_PLACE, location: '' } },
  }),
);
reg([46], 'Event sheet, reminder set', () =>
  eventSheet('chiri', {
    reminder: true,
    patch: { ...SOON, place: { ...CHIRI_PLACE, location: '' } },
  }),
);

reg([84], 'Friend sheet', () =>
  sheetOverHome(
    <FriendSheet
      friend={{ ...FRIENDS[0], name: 'Namemracte', place: place('meta') }}
      downloadMb={120}
      vote={null}
      onClose={noop}
      onJumpIn={noop}
      onShare={noop}
      onVote={noop}
    />,
  ),
);

const search = (startSearch: Partial<SearchState>, options?: MockOptions) =>
  home({ startSearch, footer: undefined, played: SEARCH_PLAYED }, options);
/** Once the keyboard is gone (Done) the bottom bar is back, as in the Figma result states. */
const searchWithNav = (
  startSearch: Partial<SearchState>,
  options?: MockOptions,
) => home({ startSearch, footer: nav, played: SEARCH_PLAYED }, options);

reg([51, 62, 66], 'Search, focused', () => search({}));
reg([52, 60], 'Search, typing', () =>
  search({ query: 'Ca', phase: 'suggest' }),
);
reg([53], 'Search, suggestions', () =>
  search({ query: 'Casa', phase: 'suggest' }),
);
reg([54], 'Search, suggestions, keyboard closed', () =>
  searchWithNav({ query: 'Casa', phase: 'suggest' }),
);
reg([55], 'Search, loading', () =>
  searchWithNav({ query: 'Casa', phase: 'loading' }, { hang: true }),
);
const MOST_ACTIVE = ['butterfly', 'genesis', 'tree'];
// The results frames' Jump back in: two played places that match "Casa" and sit at 44,y.
const SEARCH_PLAYED = [
  { ...place('crystal'), location: '44,-30' },
  { ...place('exodus'), title: 'Exodus (casa)', location: '44,12' },
];
reg([56], 'Search, results', () =>
  searchWithNav(
    { query: 'Casa', phase: 'loading' },
    {
      searchResults: {
        events: ['fashion', 'she'],
        mostActive: MOST_ACTIVE,
        favorites: ['audio', 'exodus'],
      },
    },
  ),
);
reg([57], 'Search, error', () =>
  searchWithNav({ query: 'Casa', phase: 'loading' }, { fail: ['search'] }),
);
reg([58], 'Search, no results', () =>
  searchWithNav({ query: 'Casa', phase: 'loading' }, { searchResults: {} }),
);
reg([59], 'Search, recents', () => search({ history: ['Casa'] }));
reg([63], 'Search, coordinates suggestion', () =>
  search({ query: '44,-48', phase: 'suggest' }),
);
reg([64], 'Search, coordinates results', () =>
  searchWithNav({ query: '44,-48', phase: 'loading' }),
);
reg([67], 'Search, partial coordinates', () =>
  search({ query: '44,', phase: 'suggest' }),
);
reg([68], 'Search, results in several rails', () =>
  searchWithNav(
    { query: '44,', phase: 'loading' },
    {
      searchResults: {
        featured: ['golf'],
        mostActive: MOST_ACTIVE,
        favorites: ['audio', 'exodus'],
      },
    },
  ),
);

reg([96], 'Category page', () =>
  home({ startCategory: CATEGORIES[0], footer: nav }),
);
reg([97], 'Category search', () =>
  home({
    startCategory: CATEGORIES[2],
    startCategorySearch: true,
    footer: undefined,
  }),
);

registerPreview(
  ID[93],
  entry('Story', () => (
    <Frame>
      <StoryScreen
        enabled
        place={place('antrom')}
        onBack={noop}
        onJump={noop}
      />
      <View style={styles.bar}>{nav}</View>
    </Frame>
  )),
);
registerPreview(
  ID[94],
  entry('Story, short title', () => (
    <Frame>
      <StoryScreen
        enabled
        place={{ ...PLACES[4], title: 'Rage Parkour', creator: 'Creator Name' }}
        onBack={noop}
        onJump={noop}
      />
      <View style={styles.bar}>{nav}</View>
    </Frame>
  )),
);

const OS_SHARE = 'Native OS share sheet (Share.share) over this sheet';
const OS_CALENDAR = 'Native OS calendar/chooser intent over this sheet';
registerAlias(ID[22], ID[20], 'portrait', OS_SHARE);
registerAlias(ID[32], ID[19], 'portrait', OS_SHARE);
registerAlias(ID[47], ID[38], 'portrait', OS_SHARE);
[48, 49].forEach(seq =>
  registerAlias(ID[seq], ID[39], 'portrait', OS_CALENDAR),
);
// Same expanded event under the calendar chooser; this frame titles it with the place's sample name.
reg([40], 'Event sheet, expanded, calendar', () =>
  eventSheet('chiri', {
    ...expanded,
    patch: { title: 'Meta Residence Tower - Apartments in Decentraland' },
  }),
);
// The whole expanded event sheet laid out at full length: Weekly, 1 Hr and the frame's
// `-000,-000` placeholder in the stats, six dates and the venue row.
reg([362], 'Event sheet, expanded, full length', () =>
  eventSheet('chiri', {
    ...expanded,
    patch: {
      ...SOON,
      featured: false,
      title: 'Meta Residence Tower - Apartments in Decentraland',
      creator: 'Lazaro',
      place: { ...CHIRI_PLACE, location: '-000,-000' },
    },
  }),
);
[25, 91].forEach(seq =>
  registerPreview(ID[seq], {
    title: 'Godot loading screen',
    orientation: 'portrait',
    notes:
      'Legacy Godot loading screen, captured rotated; the RN loading cover is loading__loading-tip01',
    render: () => <GodotPlaceholder label="Loading (Godot)" />,
  }),
);

// Frames drawn scrolled: the capture scrolls the home until this rail title sits where the frame has it.
const SCROLLED: Record<number, { text: string; y: number }> = {
  26: { text: 'Friends online', y: 619 },
  27: { text: 'Friends online', y: 619 },
  35: { text: 'Friends online', y: 619 },
  56: { text: 'Events', y: 200 },
  71: { text: 'Friends online', y: 620 },
  72: { text: 'Favorites', y: 738 },
  73: { text: 'Friends online', y: 200 },
  75: { text: 'Favorites', y: 739 },
  78: { text: 'Friends online', y: 620 },
  92: { text: 'Friends online', y: 610 },
  95: { text: 'Popular', y: 850 },
};
// Frames that draw the whole scroll at once (720 × their height): captured at that height.
const TALL: Record<number, number> = { 98: 3368, 362: 2700 };
Object.entries(TALL).forEach(([seq, frameHeight]) => {
  const preview = getPreview(ID[Number(seq)]);
  if (preview) {
    registerPreview(ID[Number(seq)], { ...preview, frameHeight });
  }
});
Object.entries(SCROLLED).forEach(([seq, scrollTo]) => {
  const preview = getPreview(ID[Number(seq)]);
  if (preview) {
    registerPreview(ID[Number(seq)], { ...preview, scrollTo });
  }
});
const loadingRail = getPreview(ID[73]);
if (loadingRail) {
  // The frame's Last Played (a place rail after Events): here Favorites, scrolled to its loading card.
  registerPreview(ID[73], { ...loadingRail, scrollEnd: 'Favorites' });
}
