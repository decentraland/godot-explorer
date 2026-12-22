import { Image } from 'react-native';
import { PLACES } from '../discover/mockData';
import { registerPreview } from '../gallery/registry';
import type { Achievement } from './badges';
import { MOCK_PROFILE } from './mockData';
import type { PlayerControls } from './PlayerActions';
import { ProfileLandscape } from './ProfileLandscape';

const noop = () => {};
const art = require('../gallery/assets/badge-explorer-bronze.png');
const image = Image.resolveAssetSource?.(art)?.uri ?? art.uri ?? art;
const badges: Achievement[] = Array.from({ length: 12 }, (_, i) => ({
  id: `traveler-${i}`,
  name: 'Traveler Bronze',
  category: 'Explorer',
  image,
  description: 'Visit 6 different scenes in Genesis City',
  earned: i < 4,
  steps: 5,
  date: Date.UTC(2024, 1, 1),
  tiers: [],
}));
const badgeSource = {
  data: { status: 'ready' as const, items: badges },
  retry: noop,
  scenes: [0, 1].map(i => ({
    owner: { kind: 'land' as const, key: `${i},0` },
    place: { ...PLACES[0], title: 'Place Name' },
    badges: [badges[0], badges[1], badges[4]],
  })),
};
const mutual = {
  count: 16,
  faces: [1, 2, 3].map(i => ({
    address: String(i),
    name: 'Friend',
    claimed: false,
    picture: '',
  })),
};

const frames: [
  string,
  string,
  PlayerControls['relationship'],
  PlayerControls['initialOverlay']?,
][] = [
  ['685:9973', 'Overview', 'none'],
  ['685:13917', 'Add', 'none'],
  ['685:14248', 'Pending', 'sent'],
  ['685:14602', 'Friend', 'friends'],
  ['685:14939', 'SeeMore', 'none'],
  ['693:15270', 'SeeLess', 'none'],
  ['693:19921', 'Friend-Menu', 'friends', 'menu'],
  ['693:20635', 'Add-Menu', 'none', 'menu'],
  ['693:21711', 'Friend-Menu-Unmute', 'friends', 'menu'],
  ['698:23941', 'BlockFriend-Modal', 'friends', 'block'],
  ['698:23199', 'Blocked', 'blocked'],
  ['698:23573', 'Blocked-Menu', 'blocked', 'menu'],
  ['698:25409', 'UnFriend-Modal', 'friends', 'unfriend'],
  ['698:29617', 'Report-Modal', 'friends', 'report'],
  ['698:27269', 'Badges', 'friends'],
  ['698:27399', 'Badges-Scene', 'friends'],
  ['698:26717', 'Friend-Skeleton', 'loading'],
];
for (const [node, title, relationship, initialOverlay] of frames) {
  registerPreview(
    `extra/player-${title.toLowerCase()}__${node.replace(':', '-')}`,
    {
      orientation: 'landscape',
      title: `Profile-Friend-${title}`,
      notes: `Friend System ${node}`,
      scrollEnd: title === 'Badges-Scene' ? 'Scene Badges' : undefined,
      render: () => (
        <ProfileLandscape
          fullscreen
          avatarVisible={false}
          avatarProfile={MOCK_PROFILE.address}
          profile={relationship === 'loading' ? null : MOCK_PROFILE}
          onCopyAddress={noop}
          onClose={noop}
          onJump={noop}
          initialExpanded={title === 'SeeLess'}
          initialCategory={
            title === 'Badges'
              ? 'All'
              : title === 'Badges-Scene'
              ? 'Scene'
              : undefined
          }
          badgeSource={badgeSource}
          player={{
            relationship,
            initialOverlay,
            mutual,
            muted: title === 'Friend-Menu-Unmute',
            run: noop,
          }}
        />
      ),
    },
  );
}
