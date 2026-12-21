import { ReactElement } from 'react';
import { act, create } from 'react-test-renderer';
import { Image, StyleSheet } from 'react-native';
import {
  DiscoverCard,
  DiscoverCardSkeleton,
  FriendCard,
  Skeleton,
  u,
} from '@dcl/ui-native';

function render(element: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(element);
  });
  return tree;
}

describe('FriendCard', () => {
  it('shows the name and place and opens on a tap', () => {
    const onPress = jest.fn();
    const tree = render(
      <FriendCard name="Kuruk" place="Genesis Plaza" onPress={onPress} />,
    );
    const out = JSON.stringify(tree.toJSON());
    expect(out).toContain('"Kuruk"');
    expect(out).toContain('"Genesis Plaza"');
    const button = tree.root
      .findAllByProps({ accessibilityLabel: 'Kuruk' })
      .find(n => typeof n.props.onPress === 'function');
    act(() => button?.props.onPress());
    expect(onPress).toHaveBeenCalled();
  });

  it('draws the avatar when there is one, else the initial', () => {
    const withAvatar = render(
      <FriendCard
        name="kuruk"
        avatarUri="https://a/b.png"
        onPress={jest.fn()}
      />,
    );
    expect(withAvatar.root.findAllByType(Image)).toHaveLength(1);
    const initial = render(<FriendCard name="kuruk" onPress={jest.fn()} />);
    expect(JSON.stringify(initial.toJSON())).toContain('"K"');
  });

  it('shows a skeleton in the circle until the picture loads', () => {
    const tree = render(
      <FriendCard
        name="kuruk"
        avatarUri="https://a/b.png"
        onPress={jest.fn()}
      />,
    );
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(1);
    act(() => tree.root.findByType(Image).props.onLoad());
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(0);
  });

  it('falls back to the initial when the picture keeps failing', () => {
    jest.useFakeTimers();
    try {
      const tree = render(
        <FriendCard
          name="kuruk"
          avatarUri="https://a/b.png"
          onPress={jest.fn()}
        />,
      );
      const fail = () =>
        act(() =>
          tree.root
            .findByType(Image)
            .props.onError({ nativeEvent: { error: 'timeout' } }),
        );
      fail();
      act(() => jest.advanceTimersByTime(1000));
      fail();
      act(() => jest.advanceTimersByTime(3000));
      expect(tree.root.findAllByType(Skeleton)).toHaveLength(1);
      fail();
      expect(tree.root.findAllByType(Skeleton)).toHaveLength(0);
      expect(JSON.stringify(tree.toJSON())).toContain('"K"');
      act(() => tree.unmount());
    } finally {
      jest.useRealTimers();
    }
  });

  it('has no skeleton without a picture', () => {
    const tree = render(<FriendCard name="kuruk" onPress={jest.fn()} />);
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(0);
  });
});

const cardStyle = (tree: ReturnType<typeof create>, label: string) => {
  const style = tree.root
    .findAllByProps({ accessibilityLabel: label })
    .find(n => typeof n.props.style === 'function')?.props.style;
  return StyleSheet.flatten(style({ pressed: false }));
};

describe('hugging cards', () => {
  it('caps the friend card at 127.5 dp instead of fixing it', () => {
    const style = cardStyle(
      render(<FriendCard name="Ana" onPress={jest.fn()} />),
      'Ana',
    );
    expect(style.maxWidth).toBe(u(127.5));
    expect(style.width).toBeUndefined();
  });

  it('caps the Jump back in card at 190 dp instead of fixing it', () => {
    const style = cardStyle(
      render(<DiscoverCard type="backIn" title="Plaza" />),
      'Plaza',
    );
    expect(style.maxWidth).toBe(u(190));
    expect(style.width).toBeUndefined();
  });
});

describe('DiscoverCardSkeleton', () => {
  it.each(['place', 'event', 'backIn', 'friend', 'category'] as const)(
    'renders the %s type',
    type => {
      expect(
        render(<DiscoverCardSkeleton type={type} />).toJSON(),
      ).not.toBeNull();
    },
  );
});
