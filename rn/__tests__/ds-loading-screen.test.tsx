import { ReactElement } from 'react';
import { act, create } from 'react-test-renderer';
import { Image, StyleSheet, Text, View } from 'react-native';
import {
  ByLine,
  colors,
  CoverImage,
  fonts,
  LoaderBar,
  space,
  Tip,
  u,
} from '@dcl/ui-native';

function render(element: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(element);
  });
  return tree;
}

const text = (tree: ReturnType<typeof create>) => JSON.stringify(tree.toJSON());

describe('Tip', () => {
  it('shows its text and keeps the stroke out of the layout', () => {
    const tree = render(<Tip icon="menuEmote" text="Use Emotes to wave." />);
    expect(text(tree)).toContain('Use Emotes to wave.');
    const card = StyleSheet.flatten(
      tree.root.findAllByType(View)[0].props.style,
    );
    expect(card.padding).toBe(space['18']);
    expect(card.borderWidth).toBeUndefined();
    const stroke = tree.root
      .findAllByType(View)
      .find(v => StyleSheet.flatten(v.props.style)?.borderWidth);
    expect(StyleSheet.flatten(stroke!.props.style)).toMatchObject({
      position: 'absolute',
      borderWidth: u(0.5),
    });
  });
});

describe('ByLine', () => {
  const name = (variant?: 'body' | 'emphasis' | 'pill') => {
    const tree = render(
      <ByLine label="By" name="Decentraland Foundation" variant={variant} />,
    );
    const span = tree.root
      .findAllByType(Text)
      .find(t => t.props.children === 'Decentraland Foundation');
    return StyleSheet.flatten(span!.props.style);
  };

  it('puts the label in Lavender Light before the name, in one paragraph', () => {
    const tree = render(<ByLine label="By" name="Lazaro" numberOfLines={1} />);
    const [line, label] = tree.root.findAllByType(Text);
    expect(line.props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(label.props.style).color).toBe(
      colors.lavenderLight,
    );
    expect(text(tree)).toContain('Lazaro');
  });

  it('draws the name by variant: B1, B2 or Pill/Large in White 70', () => {
    expect(name().fontFamily).toBe(fonts.regular);
    expect(name('emphasis').fontFamily).toBe(fonts.semibold);
    expect(name('pill')).toMatchObject({
      fontFamily: fonts.semibold,
      color: colors.white70,
    });
  });
});

describe('CoverImage', () => {
  const laidOut = (element: ReactElement) => {
    const tree = render(element);
    act(() => {
      tree.root.findAllByType(View)[0].props.onLayout({
        nativeEvent: { layout: { width: 800, height: 360 } },
      });
    });
    return tree;
  };

  it('puts the picture in the frames’ 16:9 box, bottom-aligned, lightly blurred', () => {
    const tree = laidOut(<CoverImage uri="https://example.org/p.png" />);
    const image = tree.root.findByType(Image);
    expect(image.props.blurRadius).toBe(u(1));
    let sceneBox = image.parent!;
    while (StyleSheet.flatten(sceneBox.props.style)?.height === undefined) {
      sceneBox = sceneBox.parent!;
    }
    const box = StyleSheet.flatten(sceneBox.props.style);
    expect(box).toMatchObject({ bottom: 0, left: -u(6), right: -u(6) });
    expect(box.height).toBeCloseTo(((800 + 2 * u(6)) * 911) / 1624);
  });

  it('draws the art instead of a picture, and only the brand background without either', () => {
    const art = laidOut(<CoverImage art={<Text>art</Text>} />);
    expect(art.root.findAllByType(Image)).toHaveLength(0);
    expect(text(art)).toContain('art');
    const plain = laidOut(<CoverImage />);
    expect(plain.root.findAllByType(Image)).toHaveLength(0);
  });
});

describe('LoaderBar with a caption and a value', () => {
  it('draws them above the bar and reads the caption as its label', () => {
    const tree = render(
      <LoaderBar progress={0.1} caption="03/584 resources" value="10%" />,
    );
    expect(text(tree)).toContain('03/584 resources');
    expect(text(tree)).toContain('10%');
    const bar = tree.root.findByProps({ accessibilityRole: 'progressbar' });
    expect(bar.props.accessibilityLabel).toBe('03/584 resources');
    expect(bar.props.accessibilityValue.now).toBe(10);
  });

  it('is the bare bar without them', () => {
    const tree = render(<LoaderBar progress={0.5} />);
    expect(tree.toJSON()).toMatchObject({
      props: { accessibilityRole: 'progressbar' },
    });
  });
});
