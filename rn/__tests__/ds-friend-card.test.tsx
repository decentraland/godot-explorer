import { ReactElement } from 'react';
import { act, create } from 'react-test-renderer';
import { Image } from 'react-native';
import { DiscoverCardSkeleton, FriendCard } from '@dcl/ui-native';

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
