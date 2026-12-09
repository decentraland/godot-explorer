import { Image } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { AvatarHole } from '../src/backpack/AvatarStage';
import {
  liveAvatarPreview,
  setLiveAvatarPreview,
  useStillAvatarPreview,
} from '../src/backpack/stillPreview';
import { setCoreForTests } from '../src/core';
import type { CoreApi } from '../src/core';
import { resetCoreEventsForTests } from '../src/core/events';
import { createMockCore } from '../src/core/mock';
import type { AppListener } from '../src/core/native';

jest.mock('../src/core/hasNativeCore', () => ({
  hasNativeCore: jest.fn(() => true),
}));
const { hasNativeCore } = jest.requireMock('../src/core/hasNativeCore');

let listener: Partial<AppListener> = {};
const core = {
  ...createMockCore(),
  addListener: (l: AppListener) => {
    listener = l;
    return 1;
  },
  showAvatarPreview: jest.fn(),
  hideAvatarPreview: jest.fn(),
} as unknown as CoreApi;

beforeEach(() => {
  jest.useFakeTimers();
  resetCoreEventsForTests();
  setCoreForTests(core);
  setLiveAvatarPreview(false);
});

afterEach(() => {
  jest.useRealTimers();
});

const images = (tree: ReactTestRenderer) =>
  tree.root.findAll(n => n.type === Image && n.props.testID === 'avatar-still');

describe('still avatar preview (#3497)', () => {
  it('draws the latest image the engine sends', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AvatarHole still />);
    });
    expect(images(tree)).toHaveLength(0);
    act(() => listener.avatarStill?.('/data/avatar_still/1-1.png'));
    expect(images(tree)[0].props.source).toEqual({
      uri: 'file:///data/avatar_still/1-1.png',
    });
    act(() => listener.avatarStill?.('/data/avatar_still/1-2.png'));
    expect(images(tree)).toHaveLength(1);
    expect(images(tree)[0].props.source.uri).toBe(
      'file:///data/avatar_still/1-2.png',
    );
    act(() => tree.unmount());
  });

  it('falls back to the live view when the first image never comes', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AvatarHole still />);
    });
    act(() => jest.advanceTimersByTime(10_000));
    expect(liveAvatarPreview()).toBe(true);
    act(() => tree.unmount());
  });

  it('keeps the last image when a later one never comes', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AvatarHole still />);
    });
    act(() => listener.avatarStill?.('/data/avatar_still/1-1.png'));
    act(() => listener.avatarChanged?.({} as never));
    act(() => jest.advanceTimersByTime(10_000));
    expect(liveAvatarPreview()).toBe(false);
    expect(images(tree)).toHaveLength(1);
    act(() => tree.unmount());
  });

  it('draws no image for the live preview', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AvatarHole />);
    });
    act(() => listener.avatarStill?.('/data/avatar_still/1-1.png'));
    expect(images(tree)).toHaveLength(0);
    act(() => tree.unmount());
  });

  it('is the default, and the Dev Tools toggle brings back the live view', () => {
    const seen: boolean[] = [];
    function Probe() {
      seen.push(useStillAvatarPreview());
      return null;
    }
    act(() => {
      create(<Probe />);
    });
    act(() => setLiveAvatarPreview(true));
    expect(seen[0]).toBe(true);
    expect(seen[seen.length - 1]).toBe(false);
  });

  it('keeps the empty window in builds without the engine', () => {
    hasNativeCore.mockReturnValue(false);
    let still: boolean | undefined;
    function Probe() {
      still = useStillAvatarPreview();
      return null;
    }
    act(() => {
      create(<Probe />);
    });
    expect(still).toBe(false);
    hasNativeCore.mockReturnValue(true);
  });
});
