import { Image, StyleSheet } from 'react-native';
import {
  act,
  create,
  ReactTestInstance,
  ReactTestRenderer,
} from 'react-test-renderer';
import { HsvSliders, ItemCard, Tabs, u } from '@dcl/ui-native';

const mounted: ReactTestRenderer[] = [];
afterEach(() => act(() => mounted.splice(0).forEach(tree => tree.unmount())));

function render(element: React.ReactElement) {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(element);
  });
  mounted.push(tree);
  return tree;
}

/** The three slider thumbs (absolute 32 dp boxes), left to right: hue, saturation, brightness. */
const thumbs = (tree: ReactTestRenderer) =>
  tree.root.findAll(
    node =>
      typeof node.type === 'string' &&
      StyleSheet.flatten(node.props.style)?.position === 'absolute' &&
      StyleSheet.flatten(node.props.style)?.width === u(32),
  );
const left = (node: ReactTestInstance) =>
  StyleSheet.flatten(node.props.style).left as number;

const layoutTracks = (tree: ReactTestRenderer, width: number) => {
  const tracks = tree.root.findAll(
    node =>
      typeof node.type === 'string' &&
      typeof node.props.onLayout === 'function',
  );
  act(() =>
    tracks.forEach(track =>
      track.props.onLayout({ nativeEvent: { layout: { width, height: 24 } } }),
    ),
  );
};

describe('HsvSliders (Figma Control/ColorSliderLabeled)', () => {
  it('keeps the thumbs inside the track at both ends', () => {
    const tree = render(<HsvSliders value="#ffffff" onChange={() => {}} />);
    layoutTracks(tree, 300);
    // White: saturation 0 at the start, brightness 1 at the end.
    const [, saturation, brightness] = thumbs(tree);
    expect(left(saturation)).toBe(0);
    expect(left(brightness)).toBe(300 - u(32));
  });

  it('moves the thumbs to a colour picked outside the sliders', () => {
    const tree = render(<HsvSliders value="#000000" onChange={() => {}} />);
    layoutTracks(tree, 300);
    const before = thumbs(tree).map(left);
    act(() => tree.update(<HsvSliders value="#ff0000" onChange={() => {}} />));
    layoutTracks(tree, 300);
    const after = thumbs(tree).map(left);
    // Red: saturation and brightness at the end.
    expect(after[1]).toBe(300 - u(32));
    expect(after[2]).toBe(300 - u(32));
    expect(after).not.toEqual(before);
  });

  it('ignores the echo of its own colour, so a drag does not jump back', () => {
    const sent: string[] = [];
    const tree = render(
      <HsvSliders value="#ff0000" onChange={hex => sent.push(hex)} />,
    );
    layoutTracks(tree, 300);
    const track = tree.root.findAll(
      node =>
        typeof node.type === 'string' &&
        typeof node.props.onResponderGrant === 'function',
    )[2];
    act(() =>
      track.props.onResponderGrant({
        nativeEvent: { locationX: u(16) + (300 - u(32)) / 2, touches: [] },
        touchHistory: { touchBank: [] },
      }),
    );
    const dragged = thumbs(tree).map(left);
    expect(sent.length).toBeGreaterThan(0);
    act(() =>
      tree.update(
        <HsvSliders value={sent[sent.length - 1]} onChange={() => {}} />,
      ),
    );
    expect(thumbs(tree).map(left)).toEqual(dragged);
  });
});

describe('Tabs (Figma Tab/Underline)', () => {
  it('hugs the label with 16 px under it for the underline, no top padding', () => {
    const tree = render(
      <Tabs
        items={[{ key: 'a', label: 'All' }]}
        active="a"
        onChange={() => {}}
      />,
    );
    const tab = tree.root.find(
      node =>
        typeof node.type === 'string' && node.props.accessibilityRole === 'tab',
    );
    const style = StyleSheet.flatten(tab.props.style);
    expect(style.height).toBeUndefined();
    expect(style.paddingTop).toBeUndefined();
    expect(style.paddingBottom).toBe(u(8));
  });
});

describe('ItemCard action bar', () => {
  it('reports a tap on the bar apart from a tap on the card', () => {
    const onPress = jest.fn();
    const onAction = jest.fn();
    const tree = render(
      <ItemCard
        state="detail"
        actionLabel="Detail"
        price="12"
        onPress={onPress}
        onAction={onAction}
      />,
    );
    const bar = tree.root.find(
      node =>
        node.props.accessibilityLabel === 'Detail' &&
        typeof node.props.onPress === 'function',
    );
    act(() => bar.props.onPress());
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('ItemCard thumbnail', () => {
  it('asks for a thumbnail again after it fails to load, so a dropped connection does not leave the card blank', () => {
    jest.useFakeTimers();
    try {
      const tree = render(<ItemCard thumbnail="https://peer/contents/abc" />);
      const first = tree.root.findByType(Image);
      act(() => first.props.onError?.({ nativeEvent: { error: 'offline' } }));
      act(() => jest.advanceTimersByTime(60_000));
      const again = tree.root.findByType(Image);
      // A new image view: the platform's image loader requests the URL again.
      expect(again).not.toBe(first);
      expect(again.props.source).toEqual({ uri: 'https://peer/contents/abc' });
    } finally {
      jest.useRealTimers();
    }
  });
});
