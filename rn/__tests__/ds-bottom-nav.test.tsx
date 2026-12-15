import { act, create } from 'react-test-renderer';
import { Image, StyleSheet, View } from 'react-native';
import { BottomNav, ProfilePicture, u } from '@dcl/ui-native';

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

describe('BottomNav portrait height', () => {
  const height = (bottomInset?: number) => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <BottomNav
          active="explore"
          bottomInset={bottomInset}
          onChange={jest.fn()}
        />,
      );
    });
    const bar = StyleSheet.flatten(tree.root.findAllByType(View)[0].props.style);
    return bar.paddingTop + u(41) + bar.paddingBottom;
  };

  it('is the Figma 90 without an inset', () => {
    expect(height()).toBeCloseTo(u(16) + u(41) + u(33));
  });

  it('keeps 90 when the inset fits in the design gap', () => {
    expect(height(u(33))).toBeCloseTo(height());
    expect(height(u(13))).toBeCloseTo(height());
  });

  it('grows by the inset only past the design gap', () => {
    expect(height(u(48))).toBeCloseTo(u(16) + u(41) + u(48));
  });
});
