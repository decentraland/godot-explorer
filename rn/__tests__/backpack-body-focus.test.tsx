import { PixelRatio, View } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BottomSheet, control, space, u } from '@dcl/ui-native';
import { BackpackScreen } from '../src/backpack/BackpackScreen';
import { BackpackState } from '../src/backpack/backpackState';
import { AvatarHole } from '../src/backpack/AvatarStage';
import { createMockApi } from '../src/backpack/mockApi';
import { setCoreForTests } from '../src/core';
import type { CoreApi } from '../src/core';
import { createMockCore } from '../src/core/mock';
import { CameraFocus } from '../src/core/native';
import * as stillPreview from '../src/backpack/stillPreview';

const mockCore = {
  ...createMockCore(),
  showAvatarPreview: jest.fn(),
  hideAvatarPreview: jest.fn(),
  control: jest.fn(),
  avatarState: () => undefined,
} as CoreApi;

beforeEach(() => {
  jest.mocked(mockCore.control).mockClear();
  setCoreForTests(mockCore);
});

const metrics = {
  frame: { x: 0, y: 0, width: 400, height: 900 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const AREA = 800;
const mounted: ReactTestRenderer[] = [];

async function mount(options: { initial?: Partial<BackpackState> } = {}) {
  const api = createMockApi();
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>
        <BackpackScreen
          api={api}
          initial={options.initial}
          emptyCopy="marketplace_link"
          credits={false}
          footer={null}
        />
      </SafeAreaProvider>,
    );
  });
  mounted.push(tree);
  await act(async () => {});
  return { tree, api };
}

afterEach(async () => {
  act(() => mounted.splice(0).forEach(tree => tree.unmount()));
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
  });
});

const previewClips = () =>
  jest
    .mocked(mockCore.control)
    .mock.calls.map(([command]) => command)
    .filter(command => command.tag === 'PreviewClip')
    .map(command => (command as { inner: { bottom: number } }).inner.bottom);

const focusCalls = (api: ReturnType<typeof createMockApi>) =>
  api.calls
    .filter(command => command.tag === 'FocusCamera')
    .map(command => (command as { inner: { focus: CameraFocus } }).inner.focus);

const lastFocus = (api: ReturnType<typeof createMockApi>) =>
  focusCalls(api).at(-1);

const areaOf = (tree: ReactTestRenderer) => {
  let node = tree.root.findByType(BottomSheet).parent;
  while (node && typeof node.props.onLayout !== 'function') {
    node = node.parent;
  }
  if (!node) {
    throw new Error('portrait area not found');
  }
  return node;
};

/** The test renderer has no layout pass: measure the portrait area and the avatar hole. */
const layoutPortrait = (tree: ReactTestRenderer) => {
  const hole = tree.root.findByType(AvatarHole);
  hole.findAllByType(View)[0].instance.measureInWindow = (
    report: (...rect: number[]) => void,
  ) => report(0, 0, 400, AREA);
  act(() =>
    areaOf(tree).props.onLayout({
      nativeEvent: { layout: { width: 400, height: AREA } },
    }),
  );
};

const top = u(43);
const headerBottom = top + control['pill-lg'] + space['30'];
const visible = (amount: number) =>
  Math.round(Math.max(0, AREA - amount - headerBottom) * PixelRatio.get());
const halfHeight = Math.round(AREA * 0.531);
const peekHeight = u(27);

const dragTo = (tree: ReactTestRenderer, amount: number) =>
  act(() => tree.root.findByType(BottomSheet).props.onVisibleChange(amount));

describe('Backpack portrait framing', () => {
  it.each(['body', 'all'] as const)(
    '%s frames the whole body above the drawer at rest and while dragged',
    async tab => {
      const { tree } = await mount({ initial: { tab } });
      layoutPortrait(tree);
      const clip = tree.root.findByType(AvatarHole).props.clip as number;
      expect(clip).toBe(visible(halfHeight));
      expect(clip).toBeGreaterThan(0);
      expect(previewClips().at(-1)).toBe(clip);
      dragTo(tree, halfHeight + 120);
      expect(previewClips().at(-1)).toBe(visible(halfHeight + 120));
      dragTo(tree, peekHeight);
      expect(previewClips().at(-1)).toBe(visible(peekHeight));
      expect(visible(peekHeight)).toBeGreaterThan(clip);
    },
  );

  it('keeps the strip framing for the other wearable tabs', async () => {
    const { tree } = await mount({ initial: { tab: 'face' } });
    layoutPortrait(tree);
    expect(tree.root.findByType(AvatarHole).props.clip).toBe(
      visible(halfHeight),
    );
    dragTo(tree, peekHeight);
    expect(previewClips().at(-1)).toBe(visible(peekHeight));
  });

  it('leaves the whole window unframed in Emotes at rest and while dragged', async () => {
    const { tree } = await mount({ initial: { mode: 'emotes' } });
    layoutPortrait(tree);
    expect(tree.root.findByType(AvatarHole).props.clip).toBeUndefined();
    dragTo(tree, halfHeight + 120);
    dragTo(tree, peekHeight);
    expect(previewClips().every(bottom => bottom === -1)).toBe(true);
  });

  it('keeps the still snapshot path out of the live clip', async () => {
    const still = jest.spyOn(stillPreview, 'useStillAvatarPreview');
    still.mockReturnValue(true);
    try {
      const { tree } = await mount({ initial: { tab: 'body' } });
      layoutPortrait(tree);
      expect(tree.root.findByType(AvatarHole).props.still).toBe(true);
      expect(tree.root.findByType(AvatarHole).props.clip).toBe(
        visible(halfHeight),
      );
      expect(previewClips()).toEqual([]);
    } finally {
      still.mockRestore();
    }
  });
});

describe('Backpack focus', () => {
  it.each(['body', 'all'] as const)(
    '%s defaults to the full-body Overall focus, not the previous tab focus',
    async tab => {
      const { tree, api } = await mount({
        initial: { tab: 'face', slotByTab: { face: 'hair' } },
      });
      expect(lastFocus(api)).toBe(CameraFocus.Head);
      api.calls.splice(0);
      act(() =>
        tree.root
          .findAll(
            node =>
              node.props.accessibilityLabel ===
                (tab === 'all' ? 'ALL' : 'BODY') &&
              typeof node.props.onPress === 'function',
          )[0]
          .props.onPress(),
      );
      expect(lastFocus(api)).toBe(CameraFocus.Overall);
    },
  );

  it('keeps the category focus of the other tabs', async () => {
    const face = await mount({
      initial: { tab: 'face', slotByTab: { face: 'hair' } },
    });
    expect(lastFocus(face.api)).toBe(CameraFocus.Head);
    const clothing = await mount({
      initial: { tab: 'clothing', slotByTab: { clothing: 'upper_body' } },
    });
    expect(lastFocus(clothing.api)).toBe(CameraFocus.Torso);
    const legs = await mount({
      initial: { tab: 'clothing', slotByTab: { clothing: 'lower_body' } },
    });
    expect(lastFocus(legs.api)).toBe(CameraFocus.Legs);
    const extras = await mount({
      initial: { tab: 'extras', slotByTab: { extras: 'hat' } },
    });
    expect(lastFocus(extras.api)).toBe(CameraFocus.Head);
  });
});
