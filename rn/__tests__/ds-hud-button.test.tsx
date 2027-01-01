import { ReactElement } from 'react';
import { StyleSheet } from 'react-native';
import { act, create, ReactTestInstance } from 'react-test-renderer';
import { color, HudCircleButton } from '@dcl/ui-native';

function render(element: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(element);
  });
  return tree;
}

const flat = (node: ReactTestInstance) =>
  StyleSheet.flatten(node.props.style) ?? {};

const iconNames = (tree: ReturnType<typeof create>) =>
  tree.root
    .findAll(n => typeof n.props.name === 'string' && 'size' in n.props)
    .map(n => n.props.name);

const views = (tree: ReturnType<typeof create>) =>
  tree.root.findAll(n => String(n.type) === 'View');

const strokes = (tree: ReturnType<typeof create>) =>
  views(tree).filter(
    n => flat(n).borderColor === color.icon.hud && flat(n).borderWidth,
  );

const glows = (tree: ReturnType<typeof create>) =>
  views(tree).filter(n => Array.isArray(flat(n).boxShadow));

describe('HudCircleButton', () => {
  const chat = (active: boolean) =>
    render(
      <HudCircleButton
        icon="chat"
        activeIcon="chatFilled"
        label="Chat"
        size={33}
        active={active}
        onPress={() => {}}
      />,
    );

  it('shows the filled icon and the icon/hud border while selected', () => {
    const tree = chat(true);
    expect(iconNames(tree)).toEqual(['chatFilled']);
    expect(strokes(tree)).toHaveLength(1);
  });

  it('goes back to the outline icon and no border when deselected', () => {
    const tree = chat(false);
    expect(iconNames(tree)).toEqual(['chat']);
    expect(strokes(tree)).toHaveLength(0);
  });

  // Android drops the inset glow when a border is toggled on the view that draws it.
  it('never puts the border on the glow view', () => {
    for (const tree of [chat(true), chat(false)]) {
      const glow = glows(tree);
      expect(glow).toHaveLength(1);
      expect(flat(glow[0]).borderWidth).toBeUndefined();
    }
  });

  // Figma Button/HUD: a 16 px dot on the 66 px button, the same dot at 4/3 on the 88 px one.
  it('scales the unread dot with the button, from its top right', () => {
    const dotScale = (size: number) => {
      const tree = render(
        <HudCircleButton
          icon="chat"
          label="Chat"
          size={size}
          badge
          onPress={() => {}}
        />,
      );
      const box = views(tree).find(n => flat(n).transform)!;
      return {
        scale: (flat(box).transform as { scale: number }[])[0].scale,
        top: flat(box).top,
      };
    };
    expect(dotScale(33)).toEqual({ scale: 1, top: 0 });
    expect(dotScale(44).scale).toBeCloseTo(4 / 3);
  });
});
