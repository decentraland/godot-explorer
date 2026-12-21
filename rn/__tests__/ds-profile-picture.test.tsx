import { act, create } from 'react-test-renderer';
import { Image, StyleSheet, Text, View } from 'react-native';
import { ProfilePicture, Skeleton } from '@dcl/ui-native';

function render(props: Partial<Parameters<typeof ProfilePicture>[0]> = {}) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <ProfilePicture
        size={40}
        backdrop="#abcdef"
        fallback={<Text>K</Text>}
        {...props}
      />,
    );
  });
  return tree;
}

const box = (tree: ReturnType<typeof create>) =>
  StyleSheet.flatten(tree.root.findAllByType(View)[0].props.style);

describe('ProfilePicture', () => {
  it('is a skeleton, without its backdrop, until the picture loads', () => {
    const tree = render({ uri: 'https://f/a.png' });
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(1);
    expect(box(tree).backgroundColor).toBeUndefined();
    act(() => tree.root.findByType(Image).props.onLoad());
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(0);
    expect(box(tree).backgroundColor).toBe('#abcdef');
  });

  it('clips to a circle with overflow hidden', () => {
    const style = box(render({ uri: 'https://f/a.png' }));
    expect(style.overflow).toBe('hidden');
    expect(style.borderRadius).toBe(style.width / 2);
  });

  it('shows the fallback with no picture or when it fails', () => {
    const none = render();
    expect(none.root.findAllByType(Skeleton)).toHaveLength(0);
    expect(JSON.stringify(none.toJSON())).toContain('"K"');
    const broken = render({ uri: 'https://f/missing.png' });
    act(() =>
      broken.root
        .findByType(Image)
        .props.onError({ nativeEvent: { error: 'Failed', responseCode: 404 } }),
    );
    expect(broken.root.findAllByType(Skeleton)).toHaveLength(0);
    expect(JSON.stringify(broken.toJSON())).toContain('"K"');
    act(() => broken.unmount());
  });

  it('starts over when the picture changes', () => {
    const tree = render({ uri: 'https://f/a.png' });
    act(() => tree.root.findByType(Image).props.onLoad());
    act(() =>
      tree.update(
        <ProfilePicture
          size={40}
          uri="https://f/b.png"
          fallback={<Text>K</Text>}
        />,
      ),
    );
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(1);
  });
});
