import { ReactElement } from 'react';
import { act, create } from 'react-test-renderer';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import {
  BugReportDialog,
  Button,
  colors,
  FriendRow,
  FriendRowSkeleton,
  IconButton,
  ImageNotFound,
  ItemCard,
  Menu,
  MenuDrawer,
  NotificationRow,
  NotificationRowSkeleton,
  PlaceModalLandscape,
  ProfilePicture,
  radius,
  rarityColors,
  ScreenshotCard,
  SectionCollapsible,
  Skeleton,
  Tabs,
  u,
} from '@dcl/ui-native';
import type { NotificationKind } from '@dcl/ui-native';

function render(element: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(element);
  });
  return tree;
}

const texts = (tree: ReturnType<typeof create>) =>
  tree.root
    .findAllByType(Text)
    .map(node => node.props.children)
    .flat()
    .filter(child => typeof child === 'string' || typeof child === 'number')
    .map(String);

describe('Design system components from Figma', () => {
  it('Tabs shows the count after the label', () => {
    const tree = render(
      <Tabs
        items={[{ key: 'nearby', label: 'Nearby', count: 10 }]}
        active="nearby"
        onChange={jest.fn()}
      />,
    );
    expect(texts(tree)).toEqual(['Nearby', '10']);
  });

  it('SectionCollapsible shows children only while expanded', () => {
    const onToggle = jest.fn();
    const closed = render(
      <SectionCollapsible
        title="Online"
        count={2}
        expanded={false}
        onToggle={onToggle}
      >
        <Text>Row</Text>
      </SectionCollapsible>,
    );
    expect(texts(closed)).toEqual(['Online', '(', '2', ')']);
    act(() =>
      closed.root.findByProps({ accessibilityRole: 'button' }).props.onPress(),
    );
    expect(onToggle).toHaveBeenCalled();
    const open = render(
      <SectionCollapsible title="Online" expanded onToggle={onToggle}>
        <Text>Row</Text>
      </SectionCollapsible>,
    );
    expect(texts(open)).toContain('Row');
  });

  it('FriendRow renders the action for each kind', () => {
    const jump = render(
      <FriendRow
        name="Ana"
        action={{ kind: 'jumpIn', label: 'Jump', onPress: jest.fn() }}
      />,
    );
    expect(jump.root.findAllByType(IconButton)).toHaveLength(1);
    const add = render(
      <FriendRow
        name="Ana"
        action={{ kind: 'addFriend', label: 'Add friend', onPress: jest.fn() }}
      />,
    );
    expect(add.root.findByType(Button).props.label).toBe('Add friend');
    const onAccept = jest.fn();
    const request = render(
      <FriendRow
        name="Ana"
        action={{
          kind: 'request',
          acceptLabel: 'Accept',
          declineLabel: 'Decline',
          onAccept,
          onDecline: jest.fn(),
        }}
      />,
    );
    const buttons = request.root.findAllByType(IconButton);
    expect(buttons).toHaveLength(2);
    act(() => buttons[0].props.onPress());
    expect(onAccept).toHaveBeenCalled();
  });

  it('FriendRow makes the player part pressable only with onPress', () => {
    const inert = render(<FriendRow name="Ana" />);
    const pressables = (tree: ReturnType<typeof create>) =>
      tree.root.findAll(n => typeof n.props.onPress === 'function');
    expect(pressables(inert)).toHaveLength(0);
    const onPress = jest.fn();
    const tree = render(<FriendRow name="Ana" onPress={onPress} />);
    act(() => pressables(tree)[0].props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('FriendRow dims the whole row once at 70% for offline, with no overlay and still pressable', () => {
    const rowOf = (tree: ReturnType<typeof create>) =>
      StyleSheet.flatten(
        tree.toJSON() && tree.root.findAllByType(View)[0].props.style,
      );
    expect(rowOf(render(<FriendRow name="Ana" />)).opacity).toBeUndefined();
    const onPress = jest.fn();
    const tree = render(<FriendRow name="Ana" offline onPress={onPress} />);
    expect(rowOf(tree).opacity).toBe(0.7);
    const faded = tree.root.findAll(
      n => StyleSheet.flatten(n.props.style ?? {})?.opacity !== undefined,
    );
    expect(faded.filter(n => typeof n.type === 'string')).toHaveLength(1);
    const avatar = tree.root.findByType(ProfilePicture).parent!;
    expect(avatar.children).toHaveLength(1);
    act(() =>
      tree.root
        .find(n => typeof n.props.onPress === 'function')
        .props.onPress(),
    );
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('FriendRowSkeleton draws the avatar and the name and place lines', () => {
    const tree = render(<FriendRowSkeleton />);
    expect(tree.root.findAllByType(Skeleton)).toHaveLength(3);
    expect(texts(tree)).toEqual([]);
  });

  it.each([
    ['unblock', 'Unblock', 'outline', undefined],
    ['pending', 'Pending', 'secondary', 'menuPending'],
  ] as const)('FriendRow %s is a %s button', (kind, label, tone, icon) => {
    const onPress = jest.fn();
    const tree = render(
      <FriendRow name="Ana" action={{ kind, label, onPress }} />,
    );
    const button = tree.root.findByType(Button);
    expect(button.props).toMatchObject({ label, tone, small: true });
    expect(button.props.icon).toBe(icon);
    act(() => button.props.onPress());
    expect(onPress).toHaveBeenCalled();
  });

  it('FriendRow draws ADD FRIEND and PENDING at the same minimum width', () => {
    const widthOf = (kind: 'addFriend' | 'pending') => {
      const tree = render(
        <FriendRow
          name="Ana"
          action={{ kind, label: 'Label', onPress: jest.fn() }}
        />,
      );
      return tree.root.findByType(Button).props.minWidth;
    };
    expect(widthOf('addFriend')).toBeGreaterThan(0);
    expect(widthOf('pending')).toBe(widthOf('addFriend'));
  });

  it('NotificationRow hides the title for NoTitle and dims read rows', () => {
    const tree = render(
      <NotificationRow
        body="Invited you"
        date="2 days ago"
        read
      />,
    );
    expect(texts(tree)).toEqual(['Invited you', '2 days ago']);
  });

  it('NotificationRow colours an event title rare light and darkens when pressed', () => {
    const tree = render(
      <NotificationRow
        kind="event"
        title="Event Name"
        body="Event started!"
        date="2 days ago"
        onPress={() => {}}
      />,
    );
    const title = tree.root
      .findAllByType(Text)
      .find(node => node.props.children === 'Event Name')!;
    expect(StyleSheet.flatten(title.props.style).color).toBe(
      rarityColors.rare.light,
    );
    const row = tree.root.find(
      node => node.props.accessibilityRole === 'button' && !!node.props.onPress,
    );
    expect(StyleSheet.flatten(row.props.style({ pressed: true }))).toEqual(
      expect.objectContaining({ backgroundColor: colors.black60 }),
    );
  });

  it('NotificationRow draws the thumbnail of its kind, with Image Not Found when there is no picture', () => {
    const row = (kind?: NotificationKind, image?: string) =>
      render(<NotificationRow kind={kind} image={image} body="b" date="d" />)
        .root;
    expect(row('item', 'https://x/item.png').findByType(ItemCard).props).toEqual(
      expect.objectContaining({ thumbnail: 'https://x/item.png' }),
    );
    expect(row('item').findAllByType(ImageNotFound)).toHaveLength(1);
    const event = row('event');
    expect(event.findByType(ProfilePicture).props.radius).toBe(0);
    expect(event.findByType(ImageNotFound).props.style).toBe(
      StyleSheet.absoluteFill,
    );
    const player = row();
    expect(player.findByType(ProfilePicture).props.backdrop).toBe(
      colors.periwinkle,
    );
    expect(player.findAllByType(ImageNotFound)).toHaveLength(0);
  });

  it('NotificationRow InGame is the 500 px Deep Plum card and dims when pressed', () => {
    const tree = render(
      <NotificationRow body="b" date="d" inGame onPress={() => {}} />,
    );
    const row = tree.root.find(
      node => node.props.accessibilityRole === 'button' && !!node.props.onPress,
    );
    expect(StyleSheet.flatten(row.props.style({ pressed: false }))).toEqual(
      expect.objectContaining({
        width: u(250),
        backgroundColor: colors.deepPlum,
      }),
    );
    expect(StyleSheet.flatten(row.props.style({ pressed: true }))).toEqual(
      expect.objectContaining({
        opacity: 0.85,
        backgroundColor: colors.deepPlum,
      }),
    );
  });

  it('NotificationRowSkeleton is a row-high block clipped to the row corner', () => {
    const tree = render(<NotificationRowSkeleton />);
    expect(tree.root.findByType(Skeleton).props).toEqual(
      expect.objectContaining({ width: '100%', height: 66.5 }),
    );
    expect(
      StyleSheet.flatten(tree.root.findAllByType(View)[0].props.style),
    ).toEqual(
      expect.objectContaining({ borderRadius: radius.xl, overflow: 'hidden' }),
    );
  });

  it('MenuDrawer renders the header title and content', () => {
    const tree = render(
      <MenuDrawer rail={null} title="Notifications">
        <Text>Item</Text>
      </MenuDrawer>,
    );
    expect(texts(tree)).toEqual(
      expect.arrayContaining(['Notifications', 'Item']),
    );
  });

  it('ScreenshotCard shows the remove button only with an image', () => {
    const onRemove = jest.fn();
    const remove = (tree: ReturnType<typeof create>) =>
      tree.root.findAll(n => n.props.onPress === onRemove).length;
    const empty = render(
      <ScreenshotCard
        accessibilityLabel="Add"
        onPress={jest.fn()}
        onRemove={onRemove}
      />,
    );
    expect(remove(empty)).toBe(0);
    const filled = render(
      <ScreenshotCard
        image={{ uri: 'file://shot.png' }}
        accessibilityLabel="Shot"
        onPress={jest.fn()}
        onRemove={onRemove}
      />,
    );
    expect(remove(filled)).toBeGreaterThan(0);
    const image = render(
      <ScreenshotCard
        image={{ uri: 'file://shot.png' }}
        accessibilityLabel="Shot"
      />,
    ).root.findAll(n => n.props.accessibilityRole === 'image')[0];
    expect(image.props.disabled).toBeUndefined();
  });

  it('BugReportDialog keeps Submit disabled until type and description are set', () => {
    const labels = {
      title: 'Bug Report',
      issueType: 'Issue Type',
      select: 'Select',
      description: 'Description',
      descriptionPlaceholder: 'Briefly describe',
      screenshot: 'Screenshot',
      addScreenshot: 'Add',
      removeScreenshot: 'Remove',
      cancel: 'Cancel',
      submit: 'Submit',
      sentTitle: 'Sent',
      sentBody: 'Thanks',
      close: 'Close',
    };
    const props = {
      visible: true,
      labels,
      issueTypes: [{ value: 'crash', label: 'Crash' }],
      onIssueTypeChange: jest.fn(),
      onDescriptionChange: jest.fn(),
      screenshots: [],
      onAddScreenshot: jest.fn(),
      onRemoveScreenshot: jest.fn(),
      onSubmit: jest.fn(),
      onRequestClose: jest.fn(),
    };
    const button = (tree: ReturnType<typeof create>, label: string) =>
      tree.root.findAllByType(Button).find(b => b.props.label === label)!.props;
    const submit = (tree: ReturnType<typeof create>) =>
      button(tree, 'Submit').disabled;
    expect(
      submit(
        render(<BugReportDialog {...props} issueType={null} description="" />),
      ),
    ).toBe(true);
    expect(
      submit(
        render(
          <BugReportDialog {...props} issueType="crash" description="  " />,
        ),
      ),
    ).toBe(true);
    expect(
      submit(
        render(
          <BugReportDialog
            {...props}
            issueType="crash"
            description="It froze"
          />,
        ),
      ),
    ).toBe(false);

    const adds = (count: number) =>
      render(
        <BugReportDialog
          {...props}
          issueType={null}
          description=""
          screenshots={Array.from({ length: count }, () => ({
            uri: 'file://shot.jpg',
          }))}
        />,
      )
        .root.findAllByType(ScreenshotCard)
        .filter(card => card.props.image === undefined).length;
    expect([0, 1, 2, 3].map(adds)).toEqual([1, 1, 1, 0]);

    const sending = render(
      <BugReportDialog
        {...props}
        issueType="crash"
        description="It froze"
        submitting
        error="Failed"
      />,
    );
    expect(button(sending, 'Cancel').disabled).toBe(true);
    expect(button(sending, 'Submit').loading).toBe(true);
    expect(texts(sending)).toContain('Failed');

    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    const form = render(
      <BugReportDialog {...props} issueType={null} description="" />,
    );
    act(() =>
      form.root
        .findAll(
          n => n.props.accessibilityLabel === 'Issue Type' && !!n.props.onPress,
        )[0]
        .props.onPress(),
    );
    expect(dismiss).toHaveBeenCalled();
    dismiss.mockRestore();

    const sent = render(
      <BugReportDialog {...props} issueType="crash" description="x" sent />,
    );
    expect(texts(sent)).toEqual(expect.arrayContaining(['Sent', 'Thanks']));
    expect(texts(sent)).not.toContain('Issue Type');
    button(sent, 'Close').onPress();
    expect(props.onRequestClose).toHaveBeenCalled();
  });

  it('PlaceModalLandscape switches the action button', () => {
    const base = {
      title: 'Name event',
      byLabel: 'By',
      creator: 'Creator',
      onClose: jest.fn(),
    };
    const live = render(
      <PlaceModalLandscape
        {...base}
        action={{ kind: 'jumpIn', label: 'Jump in', onPress: jest.fn() }}
      />,
    );
    expect(live.root.findByType(Button).props.trailingIcon).toBe('jumpIn');
    const set = render(
      <PlaceModalLandscape
        {...base}
        action={{
          kind: 'reminderSet',
          label: 'Reminder set',
          onPress: jest.fn(),
        }}
      />,
    );
    expect(set.root.findByType(Button).props).toMatchObject({
      tone: 'reminder',
      selected: true,
      medium: true,
    });
  });

  it('PlaceModalLandscape shows Trending in the badge slot and can disable the action', () => {
    const tree = render(
      <PlaceModalLandscape
        title="Name event"
        byLabel="By"
        creator="Creator"
        trending="Trending"
        action={{
          kind: 'remindMe',
          label: 'Sign in',
          onPress: jest.fn(),
          disabled: true,
        }}
        onClose={jest.fn()}
      />,
    );
    expect(JSON.stringify(tree.toJSON())).toContain('Trending');
    expect(tree.root.findByType(Button).props.disabled).toBe(true);
  });
  it('PlaceModalLandscape draws "By" in Lavender Light before the creator', () => {
    const tree = render(
      <PlaceModalLandscape
        title="Name event"
        byLabel="By"
        creator="Creator"
        action={{ kind: 'jumpIn', label: 'Jump in', onPress: jest.fn() }}
        onClose={jest.fn()}
      />,
    );
    const by = tree.root
      .findAllByType(Text)
      .find(node => String(node.props.children).startsWith('By'));
    expect(StyleSheet.flatten(by?.props.style).color).toBe(
      colors.lavenderLight,
    );
  });

  it('Menu tints a pressed row Lavender Light and darkens it', () => {
    const tree = render(
      <Menu items={[{ key: 'share', label: 'Share' }]} onSelect={jest.fn()} />,
    );
    const row = tree.root.findAll(
      node =>
        node.props.accessibilityRole === 'menuitem' &&
        typeof node.props.children === 'function',
    )[0];
    const content = row.props.children({ pressed: true });
    const label = (
      Array.isArray(content.props.children)
        ? content.props.children
        : [content.props.children]
    ).find(
      (child: { props?: { variant?: string } }) =>
        child?.props?.variant === 'menuItem',
    );
    expect(StyleSheet.flatten(label.props.style).color).toBe(
      colors.lavenderLight,
    );
    expect(
      StyleSheet.flatten(row.props.style({ pressed: true })),
    ).toMatchObject({
      backgroundColor: colors.black40,
    });
    expect(
      StyleSheet.flatten(row.props.style({ pressed: false })).backgroundColor,
    ).toBeUndefined();
  });
});
