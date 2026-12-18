import { ReactElement } from 'react';
import { act, create } from 'react-test-renderer';
import { Image, StyleSheet, Text } from 'react-native';
import {
  colors,
  rarityColors,
  StreakDay,
  StreakPanel,
  StreakReward,
} from '@dcl/ui-native';

function render(element: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(element);
  });
  return tree;
}

const labelColor = (tree: ReturnType<typeof create>) =>
  StyleSheet.flatten(tree.root.findAllByType(Text)[0].props.style).color;

describe('Streak', () => {
  it('labels the day as "D" plus its number', () => {
    const tree = render(<StreakDay state="empty" day={3} />);
    const out = JSON.stringify(tree.toJSON());
    expect(out).toContain('"D"');
    expect(out).toContain('"3"');
  });

  it('colors the label by reward state', () => {
    expect(labelColor(render(<StreakDay state="current" day={1} />))).toBe(
      colors.snow,
    );
    expect(labelColor(render(<StreakDay reward state="empty" day={7} />))).toBe(
      colors.yellow,
    );
    expect(
      labelColor(
        render(<StreakDay reward state="current-completed" day={7} />),
      ),
    ).toBe(rarityColors.legendary.light);
    expect(
      labelColor(render(<StreakDay reward state="claimed" day={7} />)),
    ).toBe(rarityColors.rare.light);
  });

  it('draws one day per entry, numbered in order', () => {
    const tree = render(
      <StreakPanel
        days={[
          { state: 'completed' },
          { state: 'current' },
          { reward: true, state: 'empty' },
        ]}
      />,
    );
    expect(tree.root.findAllByType(StreakDay).map(d => d.props.day)).toEqual([
      1, 2, 3,
    ]);
  });

  it('draws every day label in rare-light on the completed panel', () => {
    const tree = render(
      <StreakPanel
        state="completed"
        days={[
          { state: 'completed' },
          { reward: true, state: 'completed-claimed' },
        ]}
      />,
    );
    expect(
      tree.root.findAllByType(StreakDay).map(d => d.props.labelColor),
    ).toEqual([rarityColors.rare.light, rarityColors.rare.light]);
  });

  it('shows the reward art at the given size', () => {
    const tree = render(<StreakReward state="claimed" size={100} />);
    expect(
      StyleSheet.flatten(tree.root.findByType(Image).props.style),
    ).toMatchObject({
      width: 100,
      height: 100,
    });
  });
});
