import { useState } from 'react';
import { act, create, ReactTestInstance } from 'react-test-renderer';
import { Animated } from 'react-native';
import { IconButton } from '@dcl/ui-native';

function Like({ initial = false }: { initial?: boolean }) {
  const [on, setOn] = useState(initial);
  return (
    <IconButton
      big
      icon={on ? 'likeFilled' : 'like'}
      accessibilityLabel="Like"
      selected={on}
      popOnSelect
      onPress={() => setOn(!on)}
    />
  );
}

function press(tree: ReturnType<typeof create>) {
  const node = tree.root
    .findAllByProps({ accessibilityLabel: 'Like' })
    .filter((n: ReactTestInstance) => typeof n.props.onPress === 'function')
    .pop();
  act(() => node!.props.onPress());
}

describe('useTogglePop', () => {
  let sequence: jest.SpyInstance;
  beforeEach(() => {
    sequence = jest.spyOn(Animated, 'sequence');
  });
  afterEach(() => sequence.mockRestore());

  it('pops only when a tap turns the toggle on', () => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(<Like />);
    });
    expect(sequence).not.toHaveBeenCalled();
    press(tree);
    expect(sequence).toHaveBeenCalledTimes(1);
    press(tree);
    expect(sequence).toHaveBeenCalledTimes(1);
  });

  it('stays still when it mounts selected or the selection comes from outside', () => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(<Like initial />);
    });
    act(() =>
      tree.update(
        <IconButton
          big
          icon="like"
          accessibilityLabel="Like"
          selected={false}
          popOnSelect
          onPress={() => {}}
        />,
      ),
    );
    act(() =>
      tree.update(
        <IconButton
          big
          icon="likeFilled"
          accessibilityLabel="Like"
          selected
          popOnSelect
          onPress={() => {}}
        />,
      ),
    );
    expect(sequence).not.toHaveBeenCalled();
  });

  it('forgets a press that did not turn it on before a later turn-on from outside', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
    const button = (selected: boolean) => (
      <IconButton
        big
        icon={selected ? 'likeFilled' : 'like'}
        accessibilityLabel="Like"
        selected={selected}
        popOnSelect
        onPress={() => {}}
      />
    );
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(button(false));
    });
    press(tree);
    now.mockReturnValue(3000);
    act(() => tree.update(button(true)));
    expect(sequence).not.toHaveBeenCalled();
    now.mockRestore();
  });
});
