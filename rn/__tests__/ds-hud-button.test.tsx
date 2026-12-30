import { ReactElement } from 'react';
import { StyleSheet } from 'react-native';
import { act, create, ReactTestInstance } from 'react-test-renderer';
import {
  color,
  colors,
  HudCircleButton,
  minTouchTarget,
  u,
} from '@dcl/ui-native';

function render(element: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(element);
  });
  return tree;
}

const noop = () => {};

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
  it('moves only the glyph when a frame draws it off the centre', () => {
    const tree = render(
      <HudCircleButton
        icon="focusExit"
        label="Exit"
        size={44}
        glyphOffset={-u(1.5)}
        onPress={noop}
      />,
    );
    const [glyph] = tree.root.findAll(
      n => flat(n).transform?.[0]?.translateY === -u(1.5),
    );
    expect(glyph).toBeDefined();
    expect(iconNames(tree)).toContain('focusExit');
  });

  it.each([33, 40, 44, 66])(
    'is a circle at size %i: width, height, radius',
    size => {
      const tree = render(
        <HudCircleButton
          icon="focusExit"
          label="Exit"
          size={size}
          onPress={noop}
        />,
      );
      const [button] = tree.root.findAll(
        n => n.props.accessibilityLabel === 'Exit' && n.props.style,
      );
      const style = flat(button);
      expect(style.width).toBe(u(size));
      expect(style.height).toBe(style.width);
      expect(style.borderRadius).toBe(u(size / 2));
      expect(style.flexShrink ?? 0).toBe(0);
      act(() => tree.unmount());
    },
  );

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

  // Focus Mode's exit glyph is two-tone as drawn: the arrow head takes the HUD colour, the door
  // and the shaft stay snow.
  it('draws the Focus Mode exit glyph in the HUD colour and snow', () => {
    const tree = render(
      <HudCircleButton
        icon="focusExit"
        label="Exit"
        size={33}
        onPress={() => {}}
      />,
    );
    const [svg] = tree.root.findAll(n => typeof n.props.xml === 'string');
    expect(svg.props.xml).toContain(`color="${color.icon.hud}"`);
    expect(svg.props.xml).toContain('fill="currentColor"');
    expect(svg.props.xml).toContain(`fill="${colors.snow}"`);
  });

  // Figma Button/HUD: Chat and Close draw a 46 px glyph in the 66 px button, Rotate a 60 px one.
  it('sizes each glyph to its Figma type', () => {
    const glyph = (icon: 'chat' | 'rotate') =>
      render(
        <HudCircleButton icon={icon} label="x" size={33} onPress={() => {}} />,
      ).root.findAll(n => n.props.name === icon && 'size' in n.props)[0].props
        .size;
    expect(glyph('chat')).toBeCloseTo(23);
    expect(glyph('rotate')).toBeCloseTo(30);
  });

  it('reaches the minimum touch target when drawn smaller', () => {
    const [pressable] = render(
      <HudCircleButton icon="chat" label="Chat" size={16} onPress={() => {}} />,
    ).root.findAll(n => typeof n.props.hitSlop === 'number');
    expect(u(16)).toBeLessThan(minTouchTarget);
    expect(u(16) + 2 * pressable.props.hitSlop).toBeCloseTo(minTouchTarget);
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
      const box = views(tree).find(
        n =>
          (flat(n).transform as { scale?: number }[] | undefined)?.[0]?.scale,
      )!;
      return {
        scale: (flat(box).transform as { scale: number }[])[0].scale,
        top: flat(box).top,
      };
    };
    expect(dotScale(33)).toEqual({ scale: 1, top: 0 });
    expect(dotScale(44).scale).toBeCloseTo(4 / 3);
  });
});
