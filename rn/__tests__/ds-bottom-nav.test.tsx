import { act, create } from 'react-test-renderer';
import { Image, StyleSheet, View } from 'react-native';
import { BottomNav, ProfilePicture, RailKey, u } from '@dcl/ui-native';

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
  // No layout engine here: the bar's height is what its styles reserve around the 41 dp items.
  const height = (bottomInset: number) => {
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
    const bar = StyleSheet.flatten(
      tree.root.findAllByType(View)[0].props.style,
    );
    return Math.max(
      Number(bar.minHeight),
      Number(bar.paddingTop) + u(41) + Number(bar.paddingBottom),
    );
  };

  it.each([0, 24, 34])(
    "is Figma's 90 dp over a %i dp safe-area inset",
    inset => {
      expect(height(inset)).toBe(u(90));
    },
  );

  it('grows only when the inset needs more room than Figma leaves under the items', () => {
    expect(height(u(60))).toBe(u(16) + u(41) + u(60));
  });
});

describe('BottomNav landscape rail', () => {
  it('lists the given destinations, labelled, and reports the pressed key', () => {
    const onChange = jest.fn();
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <BottomNav<RailKey>
          landscape
          active="alerts"
          items={[
            'explore',
            'social',
            'alerts',
            'backpack',
            'settings',
            'profile',
          ]}
          labels={{ social: 'Friends', alerts: 'Notifications' }}
          badges={{ alerts: true }}
          onChange={onChange}
        />,
      );
    });
    const tabs = tree.root.findAll(
      n =>
        n.props.accessibilityRole === 'tab' &&
        typeof n.props.onPress === 'function',
    );
    expect(tabs.map(n => n.props.accessibilityLabel)).toEqual([
      'explore',
      'Friends',
      'Notifications',
      'backpack',
      'settings',
      'profile',
    ]);
    expect(tabs[2].props.accessibilityState).toEqual({ selected: true });
    act(() => tabs[1].props.onPress());
    expect(onChange).toHaveBeenCalledWith('social');
  });

  it('ends the landscape rail with Exit, drawn with the Leave glyph', () => {
    const onChange = jest.fn();
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <BottomNav<RailKey>
          landscape
          active="explore"
          items={['explore', 'exit']}
          onChange={onChange}
        />,
      );
    });
    const tabs = tree.root.findAll(
      n =>
        n.props.accessibilityRole === 'tab' &&
        typeof n.props.onPress === 'function',
    );
    expect(tabs.map(n => n.props.accessibilityLabel)).toEqual([
      'explore',
      'exit',
    ]);
    expect(
      tabs[1].findAll(n => n.props.name === 'navLeave').length,
    ).toBeGreaterThan(0);
    act(() => tabs[1].props.onPress());
    expect(onChange).toHaveBeenCalledWith('exit');
  });
});
