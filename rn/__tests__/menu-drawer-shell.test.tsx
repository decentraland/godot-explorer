import { act, create } from 'react-test-renderer';
import { Text } from 'react-native';
import { colors, LinearFill } from '@dcl/ui-native';
import { DrawerShell } from '../src/menu/DrawerShell';

describe('DrawerShell panel', () => {
  it('fills top to bottom from Purple 450 to Purple 500, as the Figma Panel', () => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <DrawerShell
          active="discover"
          unreadNotifications={false}
          onSelect={jest.fn()}
          onExit={jest.fn()}
        >
          <Text>content</Text>
        </DrawerShell>,
      );
    });
    const fill = tree.root
      .findAllByType(LinearFill)
      .find(f => f.props.stops[0].color === colors.purple450);
    expect(fill).toBeDefined();
    expect(fill?.props.angle ?? 0).toBe(0);
    expect(fill?.props.stops).toEqual([
      { offset: 0, color: colors.purple450 },
      { offset: 1, color: colors.purple500 },
    ]);
  });
});
