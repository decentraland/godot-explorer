// The profile draws its own small controls; anything under 44dp needs `hitSlop` to reach the
// minimum touch target, and nothing else in the suite notices when one loses it.
import { ReactElement } from 'react';
import { StyleSheet } from 'react-native';
import { act, create, ReactTestInstance } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { minTouchTarget, u } from '@dcl/ui-native';
import { EditButton } from '../src/profile/EditButton';
import { EditProfile } from '../src/profile/EditProfile';
import { MOCK_PROFILE } from '../src/profile/mockData';
import { ProfileLandscape } from '../src/profile/ProfileLandscape';
import type { Profile } from '../src/profile/types';

const metrics = {
  frame: { x: 0, y: 0, width: 400, height: 900 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const mounted: ReturnType<typeof create>[] = [];
afterEach(() => act(() => mounted.splice(0).forEach(tree => tree.unmount())));

function mount(node: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>,
    );
  });
  mounted.push(tree);
  return tree;
}

/** The pressable that carries `label`; the profile has one per action. */
const pressable = (tree: ReturnType<typeof mount>, label: string) => {
  const node = tree.root
    .findAllByProps({ accessibilityLabel: label })
    .find(
      n =>
        n.props.accessibilityRole === 'button' &&
        typeof n.props.onPress === 'function',
    );
  if (!node) {
    throw new Error(`no pressable "${label}"`);
  }
  return node;
};

/** Height of the drawn control plus the slop above and below it. */
const target = (node: ReactTestInstance) => {
  const slop = node.props.hitSlop;
  const [top, bottom] =
    typeof slop === 'number'
      ? [slop, slop]
      : [slop?.top ?? 0, slop?.bottom ?? 0];
  return { top, bottom, slop };
};

const noop = () => {};
const landscape = (props: Partial<Parameters<typeof ProfileLandscape>[0]>) =>
  mount(
    <ProfileLandscape
      profile={MOCK_PROFILE}
      onClose={noop}
      onEdit={noop}
      onCopyAddress={noop}
      {...props}
    />,
  );

const edit = () =>
  mount(
    <EditProfile
      profile={{ ...MOCK_PROFILE, links: [] } as Profile}
      names={[]}
      onClose={noop}
      onSave={noop}
    />,
  );

describe('profile touch targets', () => {
  it.each(['FRIENDS', 'ADD FRIEND', 'Pending', 'Accept', 'EDIT PROFILE'])(
    'uses a Small button with a full target for %s',
    label => {
      const tree = landscape(
        label === 'EDIT PROFILE'
          ? {}
          : {
              onEdit: undefined,
              player: {
                relationship:
                  label === 'FRIENDS'
                    ? 'friends'
                    : label === 'Pending'
                    ? 'sent'
                    : label === 'Accept'
                    ? 'received'
                    : 'none',
                run: noop,
              },
            },
      );
      const button = pressable(tree, label);
      const style = StyleSheet.flatten(button.props.style({ pressed: false }));
      const height = style.minHeight;
      expect(height).toBe(u(27));
      expect(style.borderRadius).toBe(u(4));
      expect(height).toBe(pressable(tree, 'Close').props.style.height);
      act(() =>
        button.props.onLayout({
          nativeEvent: { layout: { width: u(115), height } },
        }),
      );
      const { top, bottom } = target(button);
      expect(height + top + bottom).toBeGreaterThanOrEqual(minTouchTarget);
    },
  );

  const cases = [
    {
      name: 'portrait EDIT PROFILE',
      get: () =>
        pressable(mount(<EditButton onPress={noop} />), 'EDIT PROFILE'),
      height: () => u(37),
    },
    {
      name: 'landscape card close',
      get: () => pressable(landscape({}), 'Close'),
      height: () => u(27),
    },
    {
      name: 'landscape copy address',
      get: () => pressable(landscape({}), 'Copy address'),
      height: () => 20,
    },
    {
      name: 'landscape SEE MORE',
      get: () => pressable(landscape({}), 'SEE MORE'),
      height: () => u(12),
    },
    {
      name: 'edit ADD LINK',
      get: () => pressable(edit(), 'ADD LINK'),
      height: () => u(34),
    },
    {
      name: 'edit link chip',
      get: () =>
        pressable(
          mount(
            <EditProfile
              profile={MOCK_PROFILE as Profile}
              names={[]}
              onClose={noop}
              onSave={noop}
              initial={{
                draft: {
                  links: [{ title: 'Web', url: 'https://a.com' }],
                },
              }}
            />,
          ),
          'Remove Web',
        ),
      height: () => u(32),
    },
  ];

  it.each(cases)('$name reaches 44dp', ({ get, height }) => {
    const { top, bottom } = target(get());
    expect(top + height() + bottom).toBeGreaterThanOrEqual(minTouchTarget);
  });
});
