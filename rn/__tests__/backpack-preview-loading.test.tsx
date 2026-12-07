// The LOADING ring used to be drawn by the engine inside its own view, so it landed behind the
// avatar's frozen frame or in front of it depending on which child was added last. It is now the
// design system's Spinner over an empty hole: the surface and the ring never share a frame.
import { ReactElement } from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Spinner } from '@dcl/ui-native';
import { setCoreForTests } from '../src/core';
import type { CoreApi } from '../src/core';
import { createMockCore } from '../src/core/mock';
import type { AvatarState } from '../src/core/native';
import { BackpackScreen } from '../src/backpack/BackpackScreen';
import { createMockApi } from '../src/backpack/mockApi';
import { MOCK_AVATAR } from '../src/backpack/mockCatalog';

const mockCore = {
  ...createMockCore(),
  showAvatarPreview: jest.fn(),
  hideAvatarPreview: jest.fn(),
  control: jest.fn(),
  avatarState: () => undefined,
} as CoreApi;

beforeEach(() => setCoreForTests(mockCore));

const metrics = {
  frame: { x: 0, y: 0, width: 400, height: 900 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

let avatar: AvatarState | null = null;

function screen(): ReactElement {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <BackpackScreen
        api={{ ...createMockApi(), useAvatar: () => avatar }}
        emptyCopy="marketplace_link"
        footer={null}
      />
    </SafeAreaProvider>
  );
}

function mount(): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(screen());
  });
  return tree;
}

const spinners = (tree: ReactTestRenderer) =>
  tree.root.findAllByType(Spinner).length;

/** The wrapper the engine's view hangs from; `opacity: 0` keeps it out of the frame. */
const surfaceHidden = (tree: ReactTestRenderer): boolean => {
  const [surface] = tree.root.findAll(
    node => node.props.testID === 'avatar-surface',
  );
  expect(surface).toBeDefined();
  const style = [surface.props.style].flat(Infinity).filter(Boolean);
  return style.some(
    (entry: Record<string, unknown>) => entry.opacity === 0,
  );
};

describe('avatar preview loading', () => {
  it('shows the spinner over an empty hole until the core has a look', () => {
    avatar = null;
    const tree = mount();
    expect(spinners(tree)).toBe(1);
    expect(surfaceHidden(tree)).toBe(true);
  });

  it('hands the hole back to the engine once the look arrives', () => {
    avatar = null;
    const tree = mount();
    expect(spinners(tree)).toBe(1);

    avatar = MOCK_AVATAR as AvatarState;
    act(() => {
      tree.update(screen());
    });

    expect(spinners(tree)).toBe(0);
    expect(surfaceHidden(tree)).toBe(false);
  });
});
