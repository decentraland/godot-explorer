import { act, create } from 'react-test-renderer';
import { Image, StyleSheet } from 'react-native';
import { BottomNav, ProfilePicture } from '@dcl/ui-native';

function render(
  profilePicture?: string,
  active: 'explore' | 'profile' = 'explore',
) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <BottomNav
        active={active}
        profilePicture={profilePicture}
        onChange={jest.fn()}
      />,
    );
  });
  return tree;
}

describe('BottomNav profile item', () => {
  it('shows the user face in the profile disc only', () => {
    const faces = render('https://f/me.png').root.findAllByType(Image);
    expect(faces).toHaveLength(1);
    expect(faces[0].props.source).toEqual({ uri: 'https://f/me.png' });
  });

  it('keeps the plain icon without a picture', () => {
    expect(render().root.findAllByType(Image)).toHaveLength(0);
    expect(render('').root.findAllByType(Image)).toHaveLength(0);
  });

  it('rings the disc, thicker and Orchid when selected', () => {
    const ring = (active: 'explore' | 'profile') => {
      const picture = render('https://f/me.png', active).root.findByType(
        ProfilePicture,
      );
      return StyleSheet.flatten(picture.parent?.props.style);
    };
    expect(ring('explore')).toMatchObject({ borderColor: '#FCFCFC' });
    expect(ring('profile')).toMatchObject({ borderColor: '#DF9CFF' });
    expect(ring('profile').borderWidth).toBeGreaterThan(
      ring('explore').borderWidth,
    );
  });

  it('draws the disc without a picture', () => {
    expect(render().root.findAllByType(ProfilePicture)).toHaveLength(0);
  });
});
