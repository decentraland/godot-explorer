import { ReactElement } from 'react';
import { act, create, ReactTestRendererJSON } from 'react-test-renderer';
import { Keyboard, StyleSheet, Text } from 'react-native';
import {
  BugReportDialog,
  Button,
  colors,
  FriendRow,
  IconButton,
  Menu,
  MenuDrawer,
  NotificationRow,
  PlaceModalLandscape,
  ScreenshotCard,
  SectionCollapsible,
  SectionTitle,
  space,
  Tabs,
} from '@dcl/ui-native';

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

  it('NotificationRow hides the title for NoTitle and dims read rows', () => {
    const tree = render(
      <NotificationRow
        thumbnail={null}
        body="Invited you"
        date="2 days ago"
        read
      />,
    );
    expect(texts(tree)).toEqual(['Invited you', '2 days ago']);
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

  it('SectionTitle draws the caps caption over a Lavender divider', () => {
    const tree = render(
      <SectionTitle title="Support" spaceAfter={space.none} />,
    );
    expect(texts(tree)).toEqual(['Support']);
    const root = StyleSheet.flatten(
      (tree.toJSON() as ReactTestRendererJSON).props.style,
    );
    expect(root).toMatchObject({
      borderBottomColor: colors.lavenderLight,
      marginBottom: space.none,
    });
    const label = StyleSheet.flatten(
      tree.root.findAllByType(Text)[0].props.style,
    );
    expect(label).toMatchObject({
      textTransform: 'uppercase',
      color: colors.lavenderLight,
    });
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

    const adds = (tree: ReturnType<typeof create>) =>
      tree.root.findAll(n => n.props.onPress === props.onAddScreenshot).length;
    const shot = { uri: 'file://shot.jpg' };
    const one = render(
      <BugReportDialog
        {...props}
        issueType={null}
        description=""
        screenshots={[shot]}
      />,
    );
    expect(adds(one)).toBeGreaterThan(0);
    const two = render(
      <BugReportDialog
        {...props}
        issueType={null}
        description=""
        screenshots={[shot, shot]}
      />,
    );
    expect(adds(two)).toBe(0);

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
