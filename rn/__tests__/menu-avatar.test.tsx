import { act, create } from 'react-test-renderer';
import { StyleSheet } from 'react-native';
import { colors, ProfilePicture } from '@dcl/ui-native';
import { Avatar } from '../src/menu/PersonRow';

describe('menu Avatar', () => {
  it('is the avatar colour with a White 50% ring and a 54/60 picture inside', () => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <Avatar uri="https://f/a.png" size={30} backdrop="#caff73" />,
      );
    });
    const picture = tree.root.findByType(ProfilePicture);
    const ring = StyleSheet.flatten(picture.parent?.props.style);
    expect(ring.backgroundColor).toBe('#caff73');
    expect(ring.borderColor).toBe(colors.white50);
    expect(picture.props.size).toBeCloseTo(27);
  });
});
