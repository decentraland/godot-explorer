import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { Dimensions, Keyboard, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { space } from '@dcl/ui-native';
import { ChatPanel, keyboardLift, typingBottom } from '../src/hud/ChatPanel';

async function renderTyping(opts: {
  portrait: boolean;
  keyboardHeight: number;
}) {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 360, height: 800 },
          insets: { top: 0, left: 0, right: 0, bottom: 40 },
        }}
      >
        <ChatPanel
          mode="writing"
          lines={[]}
          profiles={{}}
          nearby={[]}
          ctx={{ selfName: '', profiles: {} } as never}
          insets={{ top: 0, left: 0, right: 0, bottom: 22 }}
          draft=""
          keyboardHeight={opts.keyboardHeight}
          portrait={opts.portrait}
          onMode={() => {}}
          onSend={() => {}}
          onLink={() => {}}
        />
      </SafeAreaProvider>,
    );
  });
  const bottoms = tree.root
    .findAll(n => typeof n.type === 'string')
    .map(n => StyleSheet.flatten(n.props.style)?.bottom)
    .filter(b => b !== undefined);
  act(() => tree.unmount());
  return bottoms;
}

/** The window the panel lays out in, as `useWindowDimensions` reads it. */
function withWindow(width: number, height: number) {
  const get = Dimensions.get;
  return jest
    .spyOn(Dimensions, 'get')
    .mockImplementation(((dim: 'window' | 'screen') => ({
      ...get(dim),
      width,
      height,
    })) as never);
}

// Events measured on a Galaxy S25 (gesture navigation, 48 dp bar under the window in portrait).
const PORTRAIT = { screenY: 438, height: 294, width: 360 };
const LANDSCAPE = { screenY: 162, height: 198 };

describe('typing chat above the keyboard', () => {
  it('measures the keyboard from its top edge in the window, both orientations', () => {
    expect(keyboardLift(PORTRAIT, 780)).toBe(342);
    expect(keyboardLift(LANDSCAPE, 360)).toBe(198);
  });

  it('is the same when the OS already counts the navigation bar in the height', () => {
    expect(keyboardLift({ ...PORTRAIT, height: 342 }, 780)).toBe(342);
    expect(keyboardLift({ ...PORTRAIT, height: 390 }, 780)).toBe(342);
  });

  it('falls back to the height when the event has no top edge', () => {
    expect(keyboardLift({ height: 300 }, 780)).toBe(300);
    expect(keyboardLift({ screenY: 0, height: 300 }, 780)).toBe(300);
  });

  it('lifts by the distance plus the gap, and rests on the HUD margin without a keyboard', () => {
    expect(typingBottom(342, space.sm, 22)).toBe(342 + space.sm);
    expect(typingBottom(0, space.xs, 22)).toBe(22);
  });

  it('lifts the panel by the gallery keyboard height', async () => {
    const bottoms = await renderTyping({ portrait: true, keyboardHeight: 300 });
    expect(bottoms).toContain(300 + space.sm);
  });

  describe('with the keyboard events', () => {
    const handlers: Record<string, (e?: unknown) => void> = {};
    let tree: ReactTestRenderer;
    let dims: jest.SpyInstance;

    async function mountWriting(width: number, height: number) {
      dims = withWindow(width, height);
      jest.spyOn(Keyboard, 'addListener').mockImplementation(((
        name: string,
        fn: (e?: unknown) => void,
      ) => {
        handlers[name] = fn;
        return { remove: () => {} };
      }) as never);
      await act(async () => {
        tree = create(
          <SafeAreaProvider
            initialMetrics={{
              frame: { x: 0, y: 0, width, height },
              insets: { top: 0, left: 0, right: 0, bottom: 0 },
            }}
          >
            <ChatPanel
              mode="writing"
              lines={[]}
              profiles={{}}
              nearby={[]}
              ctx={{ selfName: '', profiles: {} } as never}
              insets={{ top: 0, left: 0, right: 0, bottom: 22 }}
              onMode={() => {}}
              onSend={() => {}}
              onLink={() => {}}
            />
          </SafeAreaProvider>,
        );
      });
    }
    const probe = () =>
      StyleSheet.flatten(
        tree.root.findByProps({ testID: 'keyboard-relayout' }).props.style,
      ).height;
    const bottom = () =>
      tree.root
        .findAll(n => typeof n.type === 'string')
        .map(n => StyleSheet.flatten(n.props.style)?.bottom)
        .filter(b => b !== undefined);
    const advance = (ms: number) =>
      act(() => {
        jest.advanceTimersByTime(ms);
      });

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => {
      act(() => tree.unmount());
      dims.mockRestore();
      jest.restoreAllMocks();
      jest.useRealTimers();
    });

    it('lifts to the measured distance in portrait', async () => {
      await mountWriting(360, 780);
      act(() => handlers.keyboardDidShow({ endCoordinates: PORTRAIT }));
      expect(bottom()).toContain(342 + space.xs);
    });

    it('lifts to the measured distance in landscape', async () => {
      await mountWriting(780, 360);
      act(() => handlers.keyboardDidShow({ endCoordinates: LANDSCAPE }));
      expect(bottom()).toContain(198 + space.xs);
    });

    it('lifts the same where the reported height already includes the bar', async () => {
      await mountWriting(360, 780);
      act(() =>
        handlers.keyboardDidShow({
          endCoordinates: { ...PORTRAIT, height: 342 },
        }),
      );
      expect(bottom()).toContain(342 + space.xs);
    });

    it('follows a partial frame with the settled one after the forced layout passes', async () => {
      await mountWriting(780, 360);
      act(() =>
        handlers.keyboardDidShow({
          endCoordinates: { screenY: 256, height: 104 },
        }),
      );
      expect(bottom()).toContain(104 + space.xs);
      const heights = [probe()];
      for (const ms of [100, 150, 250]) {
        advance(ms);
        heights.push(probe());
      }
      expect(heights).toEqual([1, 2, 1, 2]);
      act(() => handlers.keyboardDidShow({ endCoordinates: LANDSCAPE }));
      expect(bottom()).toContain(198 + space.xs);
    });

    it('keeps passing while the lift moves, so a frame that settles late is read', async () => {
      await mountWriting(780, 360);
      act(() =>
        handlers.keyboardDidShow({
          endCoordinates: { screenY: 256, height: 104 },
        }),
      );
      advance(500);
      const afterSchedule = probe();
      // Nothing moved by the last pass: no further passes.
      advance(2000);
      expect(probe()).toBe(afterSchedule);

      // A later settle: a frame lands right before the last pass, so one more pass follows it.
      act(() =>
        handlers.keyboardDidShow({
          endCoordinates: { screenY: 200, height: 160 },
        }),
      );
      advance(450);
      act(() =>
        handlers.keyboardDidShow({
          endCoordinates: { screenY: 162, height: 198 },
        }),
      );
      advance(600);
      expect(bottom()).toContain(198 + space.xs);
      // The settled frame restarted the passes, and they stop once it holds.
      const settled = probe();
      advance(3000);
      expect(probe()).toBe(settled);
    });

    it('does not re-pass forever on a lift that holds', async () => {
      await mountWriting(780, 360);
      act(() => handlers.keyboardDidShow({ endCoordinates: LANDSCAPE }));
      advance(1000);
      const held = probe();
      act(() => handlers.keyboardDidShow({ endCoordinates: LANDSCAPE }));
      advance(5000);
      expect(probe()).toBe(held);
    });
  });
});
