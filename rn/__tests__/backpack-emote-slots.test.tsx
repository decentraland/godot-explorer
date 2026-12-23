import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { ItemCard, ScrollFade } from '@dcl/ui-native';
import { act, create } from 'react-test-renderer';
import { EmoteSlots } from '../src/backpack/EmoteSlots';
import { BASE_EMOTE_PREFIX, DEFAULT_EMOTES } from '../src/backpack/emotes';

const render = (slots: string[], fade = false) => {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <EmoteSlots
        slots={slots}
        emotes={DEFAULT_EMOTES}
        selected={null}
        fade={fade}
        onSelect={() => {}}
      />,
    );
  });
  return tree;
};
const empty = () => Array.from({ length: 10 }, () => '');
const plusCount = (tree: ReturnType<typeof create>) =>
  tree.root.findAllByType(ItemCard).filter(card => card.props.empty).length;

describe('EmoteSlots', () => {
  it('fills slots from base urns and bare ids', () => {
    const slots = empty();
    slots[7] = BASE_EMOTE_PREFIX + 'wave';
    slots[8] = 'clap';
    expect(plusCount(render(slots))).toBe(8);
  });

  it('shows an equipped emote missing from the catalog as filled', () => {
    const slots = empty();
    slots[3] = 'urn:decentraland:matic:collections-v2:0xabc:0';
    expect(plusCount(render(slots))).toBe(9);
  });

  it('keeps the slots inside a CSS fade on web', () => {
    const os = Platform.OS;
    try {
      Platform.OS = 'web';
      const tree = render(empty(), true);
      const fade = tree.root.findByType(ScrollFade).findAllByType(View)[0];
      expect(StyleSheet.flatten(fade.props.style).maskImage).toContain(
        'linear-gradient(to right',
      );
      expect(fade.findAllByType(ItemCard)).toHaveLength(10);
    } finally {
      Platform.OS = os;
    }
  });

  it('ends the scrolling row in a fade in landscape only', () => {
    expect(render(empty()).root.findAllByType(ScrollFade)).toHaveLength(0);
    const tree = render(empty(), true);
    const fade = tree.root.findByType(ScrollFade);
    expect(fade.findAllByType(ScrollView)).toHaveLength(1);
    expect(
      tree.root.findAll(
        n =>
          /^Emote slot/.test(n.props.accessibilityLabel ?? '') &&
          typeof n.type === 'string',
      ),
    ).toHaveLength(10);
  });
});
