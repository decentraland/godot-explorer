import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Spinner } from '@dcl/ui-native';
import { AvatarHole } from '../src/backpack/AvatarStage';
import { useAvatar } from '../src/backpack/useAvatar';
import { core } from '../src/core';
import { applyLook, fetchPresetAvatars } from '../src/flow/presetAvatars';
import { AvatarCreate } from '../src/flow/previewScreens';

jest.mock('../src/backpack/useAvatar');
jest.mock('../src/flow/presetAvatars');

const preset = {
  id: 'default1',
  thumbnail: 'preset.png',
  bodyShape: 'body',
  wearables: [],
  hair: '#000000',
  skin: '#000000',
  eyes: '#000000',
};

const screen = () => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 400, height: 900 },
      insets: { top: 0, left: 0, right: 0, bottom: 0 },
    }}
  >
    <AvatarCreate
      selected={preset.id}
      onSelect={jest.fn()}
      onContinue={jest.fn()}
      onCustomize={jest.fn()}
      onBack={jest.fn()}
    />
  </SafeAreaProvider>
);

it('waits for the guest avatar before exposing a selected preset even after the catalog timeout', async () => {
  jest.useFakeTimers();
  const catalog = jest.spyOn(core(), 'loadAvatarCatalog').mockResolvedValue([]);
  jest.mocked(fetchPresetAvatars).mockResolvedValue([preset]);
  jest.mocked(useAvatar).mockReturnValue(null);
  let tree!: ReactTestRenderer;
  try {
    await act(async () => {
      tree = create(screen());
    });
    act(() => jest.advanceTimersByTime(6000));
    expect(tree.root.findAllByType(AvatarHole)).toHaveLength(0);
    expect(applyLook).not.toHaveBeenCalled();
    jest.mocked(useAvatar).mockReturnValue({ ...preset, emotes: [] });
    act(() => tree.update(screen()));
    expect(applyLook).toHaveBeenCalledWith(preset);
    expect(tree.root.findAllByType(AvatarHole)).toHaveLength(1);
  } finally {
    act(() => tree?.unmount());
    catalog.mockRestore();
    jest.useRealTimers();
  }
});

it('offers to try again when no starting look loads, and shows them once they do', async () => {
  const catalog = jest.spyOn(core(), 'loadAvatarCatalog').mockResolvedValue([]);
  jest.mocked(useAvatar).mockReturnValue({ ...preset, emotes: [] });
  jest.mocked(fetchPresetAvatars).mockResolvedValueOnce([]);
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(screen());
  });
  const retry = tree.root.findByProps({ accessibilityLabel: 'TRY AGAIN' });
  expect(tree.root.findAllByType(Spinner)).toHaveLength(0);
  jest.mocked(fetchPresetAvatars).mockResolvedValueOnce([preset]);
  await act(async () => retry.props.onPress());
  expect(
    tree.root.findAllByProps({ accessibilityLabel: 'TRY AGAIN' }),
  ).toHaveLength(0);
  expect(JSON.stringify(tree.toJSON())).toContain('preset.png');
  act(() => tree.unmount());
  catalog.mockRestore();
});
