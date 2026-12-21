import { ReactElement } from 'react';
import {
  act,
  create,
  ReactTestInstance,
  ReactTestRendererJSON,
} from 'react-test-renderer';
import { Linking, StyleSheet, Text, View } from 'react-native';
import {
  colors,
  DataNotice,
  Description,
  Dialog,
  Divider,
  EventDateRow,
  EventVenueRow,
  FriendHeader,
  HeroImage,
  IconButton,
  ProfilePicture,
  Scrim,
  SheetFooter,
  SheetTitle,
  space,
  u,
} from '@dcl/ui-native';

function render(element: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(element);
  });
  return tree;
}

const flat = (node: ReactTestInstance) => StyleSheet.flatten(node.props.style);
const text = (tree: ReturnType<typeof create>) => JSON.stringify(tree.toJSON());
const pressable = (tree: ReturnType<typeof create>, label: string) =>
  tree.root
    .findAllByProps({ accessibilityLabel: label })
    .find(n => typeof n.props.onPress === 'function')!;

describe('Scrim', () => {
  it('dims at Black 40%, or 60% when strong, and closes on a tap', () => {
    const onPress = jest.fn();
    const tree = render(<Scrim accessibilityLabel="Close" onPress={onPress} />);
    expect(flat(tree.root.findAllByType(View)[0]).backgroundColor).toBe(
      colors.black40,
    );
    act(() => pressable(tree, 'Close').props.onPress());
    expect(onPress).toHaveBeenCalled();
    const strong = render(<Scrim strong />);
    expect(flat(strong.root.findAllByType(View)[0]).backgroundColor).toBe(
      colors.black60,
    );
    expect(
      strong.root.findAll(n => typeof n.props.onPress === 'function'),
    ).toHaveLength(0);
  });

  it('is the dialog scrim, at 60% as before', () => {
    const tree = render(
      <Dialog visible title="T" buttons={[]} onRequestClose={() => {}} />,
    );
    expect(tree.root.findByType(Scrim).props.strong).toBe(true);
  });
});

describe('Divider', () => {
  it('draws a hairline across in the tone colour', () => {
    const style = flat(
      render(<Divider tone="white30" />).root.findByType(View),
    );
    expect(style).toMatchObject({
      height: StyleSheet.hairlineWidth,
      alignSelf: 'stretch',
      backgroundColor: colors.white30,
    });
    expect(
      flat(render(<Divider />).root.findByType(View)).backgroundColor,
    ).toBe(colors.lavender50);
  });

  it('stands up at its length when vertical', () => {
    const style = flat(
      render(<Divider vertical tone="pearl" />).root.findByType(View),
    );
    expect(style).toMatchObject({
      width: StyleSheet.hairlineWidth,
      height: u(24),
      backgroundColor: colors.pearl,
    });
  });
});

describe('HeroImage and DataNotice', () => {
  it('frames the picture at the sheet ratio with a Lavender Light rim', () => {
    const tree = render(
      <HeroImage>
        <Text>pic</Text>
      </HeroImage>,
    );
    const style = flat(tree.root.findAllByType(View)[0]);
    expect(style.aspectRatio).toBeCloseTo(624 / 368);
    expect(style.borderColor).toBe(colors.lavenderLight);
    expect(text(tree)).toContain('"pic"');
    expect(tree.root.findAllByType(DataNotice)).toHaveLength(0);
  });

  it('lays the notice strip along the bottom edge', () => {
    const tree = render(<HeroImage notice="May download up to 12 MB" />);
    const notice = tree.root.findByType(DataNotice);
    expect(notice.props.message).toBe('May download up to 12 MB');
    expect(flat(notice)).toMatchObject({ position: 'absolute', bottom: 0 });
    expect(text(tree)).toContain('"May download up to 12 MB"');
  });
});

describe('Description', () => {
  it('turns every URL into a link that opens in the browser', () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const tree = render(
      <Description label="Description" text="See https://a.b/c and more" />,
    );
    expect(text(tree)).toContain('"Description"');
    const link = tree.root
      .findAllByType(Text)
      .find(n => n.props.children === 'https://a.b/c')!;
    expect(flat(link).color).toBe(colors.periwinkle);
    act(() => {
      link.props.onPress();
    });
    expect(open).toHaveBeenCalledWith('https://a.b/c');
    open.mockRestore();
  });
});

describe('SheetTitle', () => {
  it('reports its height and has no heart without a favourite', () => {
    const onHeight = jest.fn();
    const tree = render(
      <SheetTitle
        title="Genesis Plaza"
        numberOfLines={2}
        onHeight={onHeight}
      />,
    );
    act(() =>
      tree.root
        .findAllByType(View)[0]
        .props.onLayout({ nativeEvent: { layout: { height: 25.5 } } }),
    );
    expect(onHeight).toHaveBeenCalledWith(25.5);
    expect(tree.root.findAllByType(IconButton)).toHaveLength(0);
  });

  it('draws the favourite heart, filled and selected when it is on', () => {
    const onPress = jest.fn();
    const off = render(
      <SheetTitle
        title="Genesis Plaza"
        favorite={{ on: false, label: 'Favorite', onPress }}
      />,
    );
    expect(off.root.findByType(IconButton).props).toMatchObject({
      icon: 'fav',
      selected: false,
      background: false,
      size: 36,
    });
    act(() => pressable(off, 'Favorite').props.onPress());
    expect(onPress).toHaveBeenCalled();
    const on = render(
      <SheetTitle
        title="Genesis Plaza"
        favorite={{ on: true, label: 'Favorite', onPress }}
      />,
    );
    expect(on.root.findByType(IconButton).props).toMatchObject({
      icon: 'favFilled',
      selected: true,
    });
  });
});

describe('IconButton without a background', () => {
  it('is the glyph alone at `size`', () => {
    const tree = render(
      <IconButton
        icon="fav"
        size={36}
        background={false}
        accessibilityLabel="Favorite"
        onPress={() => {}}
      />,
    );
    const host = tree.toJSON() as ReactTestRendererJSON;
    expect(StyleSheet.flatten(host.props.style) ?? {}).not.toHaveProperty(
      'width',
    );
    const svg = tree.root.findAll(n => n.props.width === u(36));
    expect(svg.length).toBeGreaterThan(0);
  });
});

describe('Event rows', () => {
  it('adds a date to the calendar', () => {
    const onAdd = jest.fn();
    const tree = render(
      <EventDateRow
        day="Mon, Jan 19."
        time="04:10pm to 06:10pm"
        calendarLabel="Add to calendar"
        onAddToCalendar={onAdd}
      />,
    );
    expect(text(tree)).toContain('"04:10pm to 06:10pm"');
    act(() => pressable(tree, 'Add to calendar').props.onPress());
    expect(onAdd).toHaveBeenCalled();
  });

  it('shows the venue before the location and jumps in', () => {
    const onJumpIn = jest.fn();
    const tree = render(
      <EventVenueRow
        venue="DCL Japan Lab"
        location="(37,-4)"
        jumpInLabel="Jump in"
        onJumpIn={onJumpIn}
      />,
    );
    const out = text(tree);
    expect(out.indexOf('DCL Japan Lab')).toBeLessThan(out.indexOf('(37,-4)'));
    act(() => pressable(tree, 'Jump in').props.onPress());
    expect(onJumpIn).toHaveBeenCalled();
    const bare = render(
      <EventVenueRow
        location="(37,-4)"
        jumpInLabel="Jump in"
        onJumpIn={onJumpIn}
      />,
    );
    expect(text(bare)).not.toContain('DCL Japan Lab');
  });
});

describe('FriendHeader and the ringed ProfilePicture', () => {
  it('shows the name, the tag and the initial in a ringed picture', () => {
    const tree = render(<FriendHeader name="kuruk" tag="#1234" />);
    const out = text(tree);
    expect(out).toContain('"kuruk"');
    expect(out).toContain('"#1234"');
    expect(out).toContain('"K"');
    expect(tree.root.findByType(ProfilePicture).props.ring).toBe(true);
  });

  it('rings the picture in 2 dp of white, 4 dp wider than it', () => {
    const tree = render(<ProfilePicture size={36} ring />);
    expect(flat(tree.root.findAllByType(View)[0])).toMatchObject({
      width: u(40),
      height: u(40),
      borderRadius: u(20),
      borderWidth: u(2),
      borderColor: colors.white,
    });
  });
});

describe('SheetFooter', () => {
  it('lays its buttons out as one row', () => {
    const tree = render(
      <SheetFooter>
        <Text>A</Text>
        <Text>B</Text>
      </SheetFooter>,
    );
    const row = tree.root.findAllByType(Text)[0].parent!;
    expect(flat(row)).toMatchObject({
      flexDirection: 'row',
      gap: space['18'],
    });
  });
});
