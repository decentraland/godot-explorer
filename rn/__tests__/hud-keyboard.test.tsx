import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { Dimensions, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { space } from '@dcl/ui-native';
import { ChatPanel, typingBottom } from '../src/hud/ChatPanel';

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

describe('typing chat above the keyboard', () => {
  it('adds the navigation bar back on Android, which reports the keyboard without it', () => {
    expect(typingBottom(300, 40, space.sm, 22, 'android')).toBe(
      300 + 40 + space.sm,
    );
    expect(typingBottom(226, 0, space.xs, 22, 'android')).toBe(226 + space.xs);
  });

  it('does not add the home indicator twice on iOS', () => {
    expect(typingBottom(336, 34, space.sm, 22, 'ios')).toBe(336 + space.sm);
  });

  it('rests on the HUD margin without a keyboard', () => {
    expect(typingBottom(0, 40, space.xs, 22, 'android')).toBe(22);
  });

  it('lifts the panel by the keyboard plus the bottom bar', async () => {
    const os = Platform.OS;
    Platform.OS = 'android';
    const bottoms = await renderTyping({ portrait: true, keyboardHeight: 300 });
    Platform.OS = os;
    expect(bottoms).toContain(300 + 40 + space.sm);
  });

  it('keeps the field above a landscape keyboard the OS has not reported', async () => {
    const bottoms = await renderTyping({ portrait: false, keyboardHeight: 0 });
    const lift = Math.round(Dimensions.get('window').height * 0.6) + space.xs;
    expect(bottoms).toContain(lift);
  });
});
