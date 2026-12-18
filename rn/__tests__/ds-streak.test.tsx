import { ReactElement } from 'react';
import { act, create } from 'react-test-renderer';
import { Image, StyleSheet, Text } from 'react-native';
import {
  Alert,
  colors,
  ModalSpecial,
  rarityColors,
  RewardTag,
  StreakDay,
  StreakDialog,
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

  it('shows the reward art at the given size', () => {
    const tree = render(<StreakReward state="claimed" size={100} />);
    expect(
      StyleSheet.flatten(tree.root.findByType(Image).props.style),
    ).toMatchObject({
      width: 100,
      height: 100,
    });
  });

  it('draws the completed panel with every label in Rare Light, at any width', () => {
    const tree = render(
      <StreakPanel
        state="completed"
        width={200}
        days={[
          { state: 'completed' },
          { reward: true, state: 'completed-claimed' },
        ]}
      />,
    );
    expect(
      tree.root.findAllByType(StreakDay).map(d => d.props.labelColor),
    ).toEqual([rarityColors.rare.light, rarityColors.rare.light]);
    expect(labelColor(tree)).toBe(rarityColors.rare.light);
    const art = StyleSheet.flatten(
      tree.root.findAllByType(Image)[0].props.style,
    );
    expect(art.width).toBe(200 - 2 * art.left);
  });
});

describe('Streak dialog', () => {
  const base = {
    visible: true,
    title: 'Light up your streak',
    rewards: [],
    rewardClaimed: false,
    tag: 'Exclusive reward',
    days: [{ state: 'current' as const }],
    completed: false,
    footer: 'A day counts when you jump into an experience.',
    onRequestClose: () => {},
  };

  it('tints the highlight and adds the lead and the guest note', () => {
    const tree = render(
      <StreakDialog
        {...base}
        body="Jump in daily for 7 days to {highlight}"
        highlight="unlock 2 rewards"
        lead="You made it!"
        footerNote="Finish setting up your account to claim your rewards."
        button={{ label: 'Let’s go!', tone: 'primary', onPress: () => {} }}
      />,
    );
    const runs = tree.root.findAllByType(Text);
    const highlight = runs.find(r => r.props.children === 'unlock 2 rewards')!;
    expect(StyleSheet.flatten(highlight.props.style).color).toBe(
      colors.lavenderLight,
    );
    const out = JSON.stringify(tree.toJSON());
    expect(out).toContain('You made it!');
    expect(out).toContain('Finish setting up your account');
    expect(out).toContain('Exclusive reward');
    expect(tree.root.findAllByType(RewardTag)).toHaveLength(1);
  });

  it('shows the claim error in the footer’s place', () => {
    const tree = render(
      <StreakDialog
        {...base}
        error={{ lead: 'Reward claim failed.', message: 'Try again.' }}
        button={{ label: 'Claim', tone: 'claim', onPress: () => {} }}
      />,
    );
    expect(tree.root.findByType(Alert).props.lead).toBe('Reward claim failed.');
    expect(JSON.stringify(tree.toJSON())).not.toContain('A day counts');
  });

  it('closes on a tap anywhere once claimed, with the line under the card', () => {
    const onRequestClose = jest.fn();
    const tree = render(
      <StreakDialog
        {...base}
        onRequestClose={onRequestClose}
        rewardClaimed
        continueLabel="Tap to continue"
        button={{
          label: 'Claimed',
          tone: 'claim',
          disabled: true,
          onPress: () => {},
        }}
      />,
    );
    expect(tree.root.findByType(ModalSpecial).props.below).toBeTruthy();
    expect(tree.root.findByType(ModalSpecial).props.above).toBeTruthy();
    act(() =>
      tree.root
        .findAll(node => node.props.accessibilityLabel === 'Tap to continue')[0]
        .props.onPress(),
    );
    expect(onRequestClose).toHaveBeenCalled();
  });
});
