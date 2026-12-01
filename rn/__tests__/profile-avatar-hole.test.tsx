// The landscape page keeps its avatar hole mounted unless the caller says otherwise, and a mounted
// hole pins the engine's transparent preview above every other route (it covers Edit Profile).
import { ReactElement } from 'react';
import { act, create } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AvatarHole } from '../src/backpack/AvatarStage';
import { MOCK_PROFILE } from '../src/profile/mockData';
import { ProfileLandscape } from '../src/profile/ProfileLandscape';

const metrics = {
  frame: { x: 0, y: 0, width: 800, height: 400 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const noop = () => {};

const mount = (node: ReactElement) => {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>,
    );
  });
  return tree;
};

const landscape = (avatarVisible?: boolean) =>
  mount(
    <ProfileLandscape
      profile={MOCK_PROFILE}
      fullscreen
      avatarVisible={avatarVisible}
      onClose={noop}
      onEdit={noop}
      onCopyAddress={noop}
    />,
  );

describe('landscape avatar hole', () => {
  it('is drawn on the page itself', () => {
    expect(landscape().root.findAllByType(AvatarHole)).toHaveLength(1);
  });

  it('is gone while another route covers the page', () => {
    expect(landscape(false).root.findAllByType(AvatarHole)).toHaveLength(0);
  });
});
