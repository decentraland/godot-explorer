import { Image, View } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { AvatarHole } from '../src/backpack/AvatarStage';
import {
  stillFraming,
  stillOpacity,
  stillTransform,
} from '../src/backpack/AvatarStill';
import {
  liveAvatarPreview,
  setLiveAvatarPreview,
  useStillAvatarPreview,
} from '../src/backpack/stillPreview';
import { setCoreForTests } from '../src/core';
import type { CoreApi } from '../src/core';
import { resetCoreEventsForTests } from '../src/core/events';
import { createMockCore } from '../src/core/mock';
import {
  type AppListener,
  CameraFocus,
  Control,
  State,
} from '../src/core/native';

jest.mock('../src/core/hasNativeCore', () => ({
  hasNativeCore: jest.fn(() => true),
}));
const { hasNativeCore } = jest.requireMock('../src/core/hasNativeCore');

const still = (path: string) => ({
  path,
  headX: 0.4,
  headY: 0.04,
  headWidth: 0.2,
  headHeight: 0.14,
});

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

/** The test renderer has no layout pass: hand every view a 400x600 frame. */
const layout = (tree: ReactTestRenderer) =>
  act(() =>
    tree.root
      .findAll(n => typeof n.props.onLayout === 'function')
      .forEach(n =>
        n.props.onLayout({
          nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 600 } },
        }),
      ),
  );

const images = (tree: ReactTestRenderer) =>
  tree.root.findAll(n => n.type === Image && n.props.testID === 'avatar-still');

describe('in-world preview handoff (#3452)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .spyOn(core, 'state')
      .mockReturnValue(
        new State.InWorld({ realm: 'mock', parcel: { x: 0, y: 0 } }),
      );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const measurement = (tree: ReactTestRenderer) =>
    tree.root.findAllByType(View)[0].instance.measureInWindow.mock.calls[0][0];

  it.each([true, false])(
    'closes after rotation before the new layout (still=%s)',
    isStill => {
      let tree!: ReactTestRenderer;
      act(() => {
        tree = create(<AvatarHole key="landscape" still={isStill} />);
      });
      act(() => measurement(tree)(0, 0, 400, 300));
      expect(core.showAvatarPreview).toHaveBeenCalledWith(
        expect.anything(),
        isStill,
      );

      act(() =>
        tree.update(
          <AvatarHole key="portrait" still={isStill} ready={false} />,
        ),
      );
      act(() => jest.advanceTimersByTime(32));
      expect(core.hideAvatarPreview).not.toHaveBeenCalled();
      act(() => tree.unmount());
      act(() => jest.advanceTimersByTime(32));
      expect(core.hideAvatarPreview).toHaveBeenCalledTimes(1);
    },
  );

  it('ignores a late measurement and closes only once during a scene load', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AvatarHole key="backpack" still />);
    });
    act(() => measurement(tree)(0, 0, 400, 300));
    act(() => tree.update(<AvatarHole key="profile" />));
    const late = measurement(tree);
    jest.mocked(core.state).mockReturnValue(
      new State.Loading({
        destination: {},
        progress: 0,
        unreachable: false,
      }),
    );
    act(() => tree.unmount());
    act(() => jest.advanceTimersByTime(32));
    act(() => late(0, 0, 300, 400));
    expect(core.showAvatarPreview).toHaveBeenCalledTimes(1);
    expect(core.hideAvatarPreview).toHaveBeenCalledTimes(1);
  });
});

describe('still avatar preview (#3497)', () => {
  it('draws the latest image the engine sends', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AvatarHole still />);
    });
    layout(tree);
    expect(images(tree)).toHaveLength(0);
    act(() => listener.avatarStill?.(still('/data/avatar_still/1-1.png')));
    expect(images(tree)[0].props.source).toEqual({
      uri: 'file:///data/avatar_still/1-1.png',
    });
    act(() => listener.avatarStill?.(still('/data/avatar_still/1-2.png')));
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
    layout(tree);
    act(() => listener.avatarStill?.(still('/data/avatar_still/1-1.png')));
    act(() => listener.avatarChanged?.({} as never));
    act(() => jest.advanceTimersByTime(10_000));
    expect(liveAvatarPreview()).toBe(false);
    expect(images(tree)).toHaveLength(1);
    act(() => tree.unmount());
  });

  it('frames the whole body, or the head for FACE, without a new capture', () => {
    const head = { x: 0.4, y: 0.04, width: 0.2, height: 0.14 };
    const body = stillFraming(400, 600, head, 0);
    expect(body.height).toBe(600);
    expect(body.width).toBe(300);
    expect(body.left).toBe(50);
    expect(body.top).toBe(0);
    const face = stillFraming(400, 600, head, 1);
    // The head spans 40% of the visible height and is centred across.
    expect(face.height * head.height).toBeCloseTo(240);
    expect(face.left + (head.x + head.width / 2) * face.width).toBeCloseTo(200);
    // Less visible (the sheet up): the body still fits whole.
    expect(stillFraming(400, 300, head, 0).height).toBe(300);
  });

  it('hides the image as the sheet covers the window', () => {
    expect(stillOpacity(600, 600)).toBe(1);
    expect(stillOpacity(240, 600)).toBe(1);
    expect(stillOpacity(120, 600)).toBe(0);
    expect(stillOpacity(195, 600)).toBeCloseTo(0.5);
  });

  it('moves and scales the image without changing its layout size', () => {
    const base = { width: 600, height: 1200 };
    const place = { width: 150, height: 300, left: 125, top: 0 };
    const [x, y, s] = stillTransform(place, base) as [
      { translateX: number },
      { translateY: number },
      { scale: number },
    ];
    expect(s.scale).toBe(0.25);
    // Scaled about its centre, the image's top-left lands on the framing's.
    expect(x.translateX + (base.width * (1 - s.scale)) / 2).toBe(125);
    expect(y.translateY + (base.height * (1 - s.scale)) / 2).toBe(0);
  });

  it('applies a changed live focus without reopening the preview or resetting zoom on relayout', () => {
    const control = jest.spyOn(core, 'control');
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AvatarHole focus={CameraFocus.Head} />);
    });
    tree.root.findByType(View).instance.measureInWindow = (
      report: (...rect: number[]) => void,
    ) => report(0, 0, 360, 710);
    layout(tree);
    expect(control).toHaveBeenCalledWith(
      new Control.FocusCamera({ focus: CameraFocus.Head }),
    );
    control.mockClear();
    layout(tree);
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(control).not.toHaveBeenCalled();
    jest.mocked(core.showAvatarPreview).mockClear();
    jest.mocked(core.hideAvatarPreview).mockClear();
    act(() => tree.update(<AvatarHole focus={CameraFocus.Overall} />));
    expect(core.showAvatarPreview).not.toHaveBeenCalled();
    expect(control).toHaveBeenCalledWith(
      new Control.FocusCamera({ focus: CameraFocus.Overall }),
    );
    expect(core.hideAvatarPreview).not.toHaveBeenCalled();
    control.mockRestore();
    act(() => tree.unmount());
  });

  it('draws no image for the live preview', () => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AvatarHole />);
    });
    act(() => listener.avatarStill?.(still('/data/avatar_still/1-1.png')));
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
    let stillMode: boolean | undefined;
    function Probe() {
      stillMode = useStillAvatarPreview();
      return null;
    }
    act(() => {
      create(<Probe />);
    });
    expect(stillMode).toBe(false);
    hasNativeCore.mockReturnValue(true);
  });
});
