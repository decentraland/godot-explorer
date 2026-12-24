import { ReactElement } from 'react';
import { act, create, ReactTestInstance } from 'react-test-renderer';
import { Image, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import {
  ActionSquareButton,
  Alert,
  BadgeBar,
  BadgeDCL,
  BadgeProfileRow,
  AppText,
  ChatHeader,
  ChatBox,
  ChatMessage,
  EmoteName,
  LoaderBar,
  Accordion,
  CreditsPack,
  EMOTE_NAME_MAX,
  MentionList,
  CommandList,
  SendButton,
  InputChat,
  NameChat,
  ItemCard,
  AvatarBackground,
  AvatarCard,
  Badge,
  DetailRow,
  DiscoverCard,
  DiscoverCardSkeleton,
  Header,
  Chip,
  EmptyState,
  Feature,
  HudCircleButton,
  Icon,
  IconButton,
  ImageNotFound,
  LogoLoader,
  NotificationBadge,
  LinkRow,
  Notification,
  Menu,
  PageDots,
  ProfileCard,
  ProgressBar,
  RarityLabel,
  Sheet,
  Skeleton,
  SnapCarousel,
  EventBadge,
  EventTimeTag,
  Tabs,
  Tooltip,
  colors,
  fonts,
  SCALE,
  u,
  indexFromOffset,
  iconNames,
} from '@dcl/ui-native';
import { demos } from './fixtures/demos';

function render(element: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(element);
  });
  return tree;
}

const text = (tree: ReturnType<typeof create>) => JSON.stringify(tree.toJSON());

function pressable(tree: ReturnType<typeof create>, label: string) {
  const node = tree.root
    .findAllByProps({ accessibilityLabel: label })
    .find((n: ReactTestInstance) => typeof n.props.onPress === 'function');
  if (!node) {
    throw new Error(`no pressable "${label}"`);
  }
  return node;
}

// Fresco's message for an HTTP error (Android); not found is not asked for again.
const notFound = {
  nativeEvent: {
    error: 'Unexpected HTTP code Response{protocol=h2, code=404, message=}',
  },
};

describe('tokens', () => {
  it('has the new Figma colours', () => {
    expect(colors.mythic).toBe('#FF4BED');
    expect(colors.iconHud).toBe('#DFD0FF');
    expect(colors.teal).toBe('#22C1C1');
    expect(colors.periwinkle).toBe('#A0ABFF');
    expect(colors.link).toBe('#A0ABFF');
    expect(colors.rubyDisabled).toBe('rgba(255,45,85,0.5)');
    expect(colors.fieldDark).toBe('#2B0847');
  });
});

describe('Icon', () => {
  it('renders every icon name', () => {
    expect(iconNames.length).toBeGreaterThan(60);
    for (const name of iconNames) {
      const tree = render(<Icon name={name} />);
      expect(tree.toJSON()).not.toBeNull();
      act(() => tree.unmount());
    }
  });
});

describe('Menu', () => {
  it('reports the pressed item and marks the selected one', () => {
    const onSelect = jest.fn();
    const tree = render(
      <Menu
        items={[
          { key: 'share', label: 'Share', icon: 'share' },
          { key: 'report', label: 'Report', selected: true, check: true },
        ]}
        onSelect={onSelect}
      />,
    );
    act(() => pressable(tree, 'Share').props.onPress());
    expect(onSelect).toHaveBeenCalledWith('share');
    expect(pressable(tree, 'Report').props.accessibilityState.selected).toBe(
      true,
    );
  });
});

describe('Cards_Discover and Cards_Backpack', () => {
  it('DiscoverCard shows ImageNotFound without an image and the event creator row', () => {
    const place = render(
      <DiscoverCard
        type="place"
        title="Genesis Plaza"
        image=""
        users="12"
        likeRate="90%"
      />,
    );
    expect(text(place)).toContain('Genesis Plaza');
    expect(text(place)).toContain('90%');
    expect(place.root.findAllByProps({ name: 'imageOff' }).length).toBe(1);
    const event = render(
      <DiscoverCard
        type="event"
        title="Party"
        image="https://example.com/a.png"
        byLabel="by"
        creator="Ana"
      />,
    );
    expect(text(event)).toContain('Ana');
    expect(event.root.findAllByProps({ name: 'imageOff' }).length).toBe(0);
  });

  it('DiscoverCard tries fallbackImage when the image is not found, then ImageNotFound', () => {
    const tree = render(
      <DiscoverCard
        type="place"
        title="Genesis Plaza"
        image="https://thumbs.example/a.webp"
        fallbackImage="https://example.com/a.png"
        users="12"
        likeRate="90%"
      />,
    );
    const image = () => tree.root.findByType(Image);
    act(() => image().props.onError(notFound));
    expect(image().props.source).toEqual({ uri: 'https://example.com/a.png' });
    expect(tree.root.findAllByProps({ name: 'imageOff' }).length).toBe(0);
    act(() => image().props.onError(notFound));
    expect(StyleSheet.flatten(image().props.style).opacity).toBe(0);
    expect(tree.root.findAllByProps({ name: 'imageOff' }).length).toBe(1);
    act(() => tree.unmount());
  });

  it('DiscoverCard shows a picture that failed in one rail once another rail drew it', () => {
    jest.useFakeTimers();
    try {
      const card = (
        <DiscoverCard
          type="place"
          title="Genesis Plaza"
          image="https://thumbs.example/plaza.webp"
          users="12"
          likeRate="90%"
        />
      );
      const popular = render(card);
      const fresh = render(card);
      const image = (tree: typeof popular) => tree.root.findByType(Image);
      act(() =>
        image(popular).props.onError({ nativeEvent: { error: 'timeout' } }),
      );
      act(() => image(fresh).props.onLoad());
      act(() => jest.advanceTimersByTime(1000));
      act(() => image(popular).props.onLoad());
      for (const tree of [popular, fresh]) {
        expect(tree.root.findAllByProps({ name: 'imageOff' })).toHaveLength(0);
        expect(StyleSheet.flatten(image(tree).props.style).opacity).not.toBe(0);
        act(() => tree.unmount());
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it('DiscoverCard BackIn shows the title beside the image, or ImageNotFound', () => {
    const tree = render(
      <DiscoverCard type="backIn" title="Genesis Plaza" image="" />,
    );
    expect(text(tree)).toContain('Genesis Plaza');
    expect(tree.root.findAllByType(ImageNotFound).length).toBe(1);
    act(() => tree.unmount());
  });

  it('DiscoverCard BackIn keeps its picture mounted under ImageNotFound, so it heals by itself', () => {
    jest.useFakeTimers();
    try {
      const tree = render(
        <DiscoverCard
          type="backIn"
          title="Genesis Plaza"
          image="https://a/backin-heal.png"
        />,
      );
      const image = () => tree.root.findByType(Image);
      const offline = { nativeEvent: { error: 'Unable to resolve host' } };
      act(() => image().props.onError(offline));
      act(() => jest.advanceTimersByTime(1000));
      act(() => image().props.onError(offline));
      act(() => jest.advanceTimersByTime(3000));
      act(() => image().props.onError(offline));
      expect(tree.root.findAllByType(ImageNotFound)).toHaveLength(1);
      const failed = image();
      act(() => jest.advanceTimersByTime(30_000));
      expect(image()).not.toBe(failed);
      act(() => image().props.onLoad());
      expect(tree.root.findAllByType(ImageNotFound)).toHaveLength(0);
      act(() => tree.unmount());
    } finally {
      jest.useRealTimers();
    }
  });

  it('Feature tries fallbackImage when the image is not found, then ImageNotFound', () => {
    const tree = render(
      <Feature
        title="Genesis Plaza"
        image="https://thumbs.example/a.webp"
        fallbackImage="https://example.com/a.png"
        jumpLabel="Jump in"
        onPress={() => {}}
      />,
    );
    const image = () => tree.root.findByType(Image);
    act(() => image().props.onError(notFound));
    expect(image().props.source).toEqual({ uri: 'https://example.com/a.png' });
    act(() => image().props.onError(notFound));
    expect(tree.root.findAllByType(ImageNotFound).length).toBe(1);
    act(() => tree.unmount());
  });

  it('Feature: the JumpIn square presses, Default is not pressable inside, no image is ImageNotFound', () => {
    const onPress = jest.fn();
    const onJump = jest.fn();
    const tree = render(
      <Feature
        title="Genesis Plaza"
        image=""
        jumpLabel="Jump in"
        onPress={onPress}
        onJump={onJump}
      />,
    );
    expect(text(tree)).toContain('Genesis Plaza');
    expect(tree.root.findAllByType(ImageNotFound).length).toBe(1);
    act(() => pressable(tree, 'Jump in').props.onPress());
    expect(onJump).toHaveBeenCalledTimes(1);
    act(() => pressable(tree, 'Genesis Plaza').props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    const side = render(
      <Feature
        title="Side"
        state="Default"
        jumpLabel="Jump in"
        onPress={onPress}
      />,
    );
    const overlay = side.root.findAll(
      (n: ReactTestInstance) =>
        n.props.pointerEvents === 'none' &&
        n.findAllByProps({ accessibilityLabel: 'Jump in' }).length > 0,
    );
    expect(overlay.length).toBeGreaterThan(0);
  });

  it('DetailRow, skeleton and AvatarCard render', () => {
    expect(text(render(<DetailRow type="coords" value="-12,40" />))).toContain(
      '-12,40',
    );
    expect(
      render(<DiscoverCardSkeleton type="event" />).toJSON(),
    ).not.toBeNull();
    const onPress = jest.fn();
    const avatar = render(
      <AvatarCard selected label="Avatar 1" onPress={onPress} />,
    );
    act(() => pressable(avatar, 'Avatar 1').props.onPress());
    expect(onPress).toHaveBeenCalled();
    expect(
      pressable(avatar, 'Avatar 1').props.accessibilityState.selected,
    ).toBe(true);
  });

  it('Header Type=Close shows only the close action', () => {
    const onClose = jest.fn();
    const tree = render(<Header title="Hidden" onClose={onClose} />);
    expect(text(tree)).not.toContain('Hidden');
    act(() => pressable(tree, 'Close').props.onPress());
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Badge, IconButton, Tabs, HudCircleButton', () => {
  it('Badge shows a count, caps it, or is a dot', () => {
    expect(text(render(<Badge count={3} />))).toContain('3');
    expect(text(render(<Badge count={120} />))).toContain('99+');
    expect(text(render(<Badge />))).not.toContain('99');
  });

  it('Tabs show a badge on the tab', () => {
    const tree = render(
      <Tabs
        items={[
          { key: 'a', label: 'Friends', badge: 4 },
          { key: 'b', label: 'Other' },
        ]}
        active="a"
        onChange={() => {}}
      />,
    );
    expect(text(tree)).toContain('4');
  });

  it('IconButton Filter shows the red dot only with badge', () => {
    const icon = (badge: boolean) => (
      <IconButton
        icon="filter"
        badge={badge}
        accessibilityLabel="Filter"
        onPress={() => {}}
      />
    );
    expect(
      render(icon(true)).root.findAllByType(NotificationBadge),
    ).toHaveLength(1);
    expect(
      render(icon(false)).root.findAllByType(NotificationBadge),
    ).toHaveLength(0);
  });

  it('HudCircleButton presses and shows its badge', () => {
    const onPress = jest.fn();
    const tree = render(
      <HudCircleButton icon="chat" label="Chat" badge={1} onPress={onPress} />,
    );
    act(() => pressable(tree, 'Chat').props.onPress());
    expect(onPress).toHaveBeenCalled();
    expect(text(tree)).toContain('1');
  });

  it('HudCircleButton with badge={true} shows the dot, not a count', () => {
    const tree = render(
      <HudCircleButton icon="chat" label="Chat" badge onPress={() => {}} />,
    );
    expect(tree.root.findAllByType(Badge)).toHaveLength(1);
    expect(tree.root.findByType(Badge).props.count).toBeUndefined();
  });
});

describe('Chat', () => {
  it('NameChat shows the tag only for an unclaimed name', () => {
    expect(text(render(<NameChat name="Ana" tag="#1a2b" />))).toContain(
      '#1a2b',
    );
    expect(
      text(render(<NameChat name="Ana" tag="#1a2b" type="claimed" />)),
    ).not.toContain('#1a2b');
  });

  it('NameChat makes the name pressable only with onPress', () => {
    const named = (tree: ReturnType<typeof render>) =>
      tree.root.findAll(
        n =>
          n.props.children === 'Ana' && typeof n.props.onPress !== 'undefined',
      );
    expect(named(render(<NameChat name="Ana" />))).toHaveLength(0);
    const onPress = jest.fn();
    const pressed = named(render(<NameChat name="Ana" onPress={onPress} />));
    act(() => pressed[0].props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('ChatMessage puts the mention before the message', () => {
    const tree = render(
      <ChatMessage
        sender={{ name: 'Ana' }}
        mention="@Bob"
        message="hi"
        type="mention"
      />,
    );
    expect(text(tree)).toMatch(/@Bob .*hi/);
  });

  it('ChatMessage draws the @name in Bold small and Regular big, as Figma does', () => {
    const at = (size: 'small' | 'big') => {
      const tree = render(
        <ChatMessage
          sender={{ name: 'Ana' }}
          mention="@Bob"
          message="hi"
          type="mention"
          size={size}
        />,
      );
      const node = tree.root.findAll(
        n => n.type === Text && n.props.children === '@Bob ',
      )[0];
      return StyleSheet.flatten(node.props.style).fontFamily;
    };
    expect(at('small')).toBe(fonts.bold);
    expect(at('big')).toBe(fonts.regular);
  });

  it('ChatMessage draws message parts with their look and taps', () => {
    const onPress = jest.fn();
    const tree = render(
      <ChatMessage
        sender={{ name: 'Ana' }}
        message={[
          { text: '@Bob', kind: 'mention' },
          { text: ' meet at ' },
          { text: '10,20', kind: 'link', onPress },
        ]}
      />,
    );
    const link = tree.root.findAll(
      n => n.type === Text && n.props.children === '10,20',
    )[0];
    expect(StyleSheet.flatten(link.props.style).color).toBe(colors.link);
    act(() => link.props.onPress());
    expect(onPress).toHaveBeenCalled();
    const at = tree.root.findAll(
      n => n.type === Text && n.props.children === '@Bob',
    )[0];
    expect(StyleSheet.flatten(at.props.style).fontFamily).toBe(fonts.bold);
  });

  it('ChatMessage fill stretches the bubble past its hug width', () => {
    const box = (fill: boolean) =>
      StyleSheet.flatten(
        render(
          <ChatMessage
            sender={{ name: 'Ana' }}
            message="hi"
            context="typing"
            fill={fill}
          />,
        ).root.findAllByType(View)[0].props.style,
      ).alignSelf;
    expect(box(false)).toBe('flex-start');
    expect(box(true)).toBe('stretch');
  });

  it('ChatMessage system types show the message without a sender', () => {
    const tree = render(
      <ChatMessage message="Unknown command. Type /help" type="systemAlert" />,
    );
    expect(text(tree)).toContain('Unknown command. Type /help');
  });

  it.each([
    ['systemInfo', '#FFB95B'],
    ['systemAlert', '#E97177'],
  ] as const)('ChatMessage %s text is %s', (type, expected) => {
    const tree = render(<ChatMessage message="Reply" type={type} />);
    const label = tree.root.findByType(AppText);
    expect(StyleSheet.flatten(label.props.style).color).toBe(expected);
  });

  it('ChatMessage commandList lists each command under the title', () => {
    const tree = render(
      <ChatMessage
        message="Available commands"
        type="commandList"
        commands={[
          {
            name: '/goto',
            description: 'Travel to a location.',
            example: 'Example: /goto 0,0',
          },
          { name: '/reload', description: 'Reload your current scene.' },
        ]}
      />,
    );
    expect(text(tree)).toMatch(
      /Available commands.*\/goto.*Travel to a location\..*Example: \/goto 0,0.*\/reload.*Reload your current scene\./s,
    );
  });

  it.each(['default', 'mention', 'systemInfo', 'commandList'] as const)(
    'ChatMessage big %s text is 28 px',
    type => {
      const tree = render(
        <ChatMessage
          message="Reply"
          mention={type === 'mention' ? 'Bob' : undefined}
          sender={{ name: 'Ana', tag: '#1a2b' }}
          size="big"
          type={type}
          commands={[{ name: '/goto', description: 'Travel to a location.' }]}
        />,
      );
      const sizes = tree.root
        .findAllByType(Text)
        .map(node => StyleSheet.flatten(node.props.style)?.fontSize)
        .filter(size => size !== undefined);
      expect(sizes.length).toBeGreaterThan(0);
      expect(new Set(sizes)).toEqual(new Set([u(14)]));
    },
  );

  it('InputChat large text is 32 px', () => {
    const tree = render(
      <InputChat
        value=""
        onChangeText={() => {}}
        onSend={() => {}}
        placeholder="Write a message"
        sendLabel="Send"
        size="large"
      />,
    );
    const style = StyleSheet.flatten(
      tree.root.findByType(TextInput).props.style,
    );
    expect(style.fontSize).toBe(u(16));
  });

  it('InputChat shows SEND only while focused', () => {
    const tree = render(
      <InputChat
        value=""
        onChangeText={() => {}}
        onSend={() => {}}
        placeholder="Write a message"
        sendLabel="Send"
      />,
    );
    expect(text(tree)).not.toContain('Send');
    act(() => tree.root.findByType(TextInput).props.onFocus());
    expect(text(tree)).toContain('Send');
    expect(tree.root.findByType(SendButton).props.disabled).toBe(true);
  });

  it('InputChat enables SEND once there is text, and keeps the landscape keyboard inline', () => {
    const tree = render(
      <InputChat
        value="hola"
        onChangeText={() => {}}
        onSend={() => {}}
        placeholder="Write a message"
        sendLabel="Send"
        autoFocus
      />,
    );
    expect(tree.root.findByType(SendButton).props.disabled).toBe(false);
    expect(tree.root.findByType(TextInput).props.disableFullscreenUI).toBe(
      true,
    );
  });

  it('ChatBox shows the channel header open and drops it while typing', () => {
    const open = render(
      <ChatBox title="Nearby" field={<Text>field</Text>}>
        <Text>messages</Text>
      </ChatBox>,
    );
    expect(text(open)).toMatch(/Nearby.*messages.*field/s);
    const typing = render(
      <ChatBox title="Nearby" typing suggestions={<Text>/goto</Text>}>
        <Text>messages</Text>
      </ChatBox>,
    );
    expect(text(typing)).not.toContain('Nearby');
    expect(text(typing)).toContain('/goto');
    const big = render(
      <ChatBox title="Nearby" typing big>
        <Text>messages</Text>
      </ChatBox>,
    );
    expect(text(big)).toMatch(/Nearby.*messages/s);
  });

  it('SendButton is Lavender, and text/disabled when disabled', () => {
    const onPress = jest.fn();
    const tree = render(<SendButton label="Send" onPress={onPress} />);
    expect(tree.root.findByType(AppText).props.style.color).toBe(
      colors.lavenderLight,
    );
    act(() =>
      tree.root.findByProps({ accessibilityLabel: 'Send' }).props.onPress(),
    );
    expect(onPress).toHaveBeenCalled();
    act(() =>
      tree.update(<SendButton label="Send" onPress={onPress} disabled />),
    );
    expect(tree.root.findByType(AppText).props.style.color).not.toBe(
      colors.lavenderLight,
    );
  });

  it('ChatHeader picks the action icon by type and hides the title in the strip', () => {
    const onAction = jest.fn();
    const header = (type?: Parameters<typeof ChatHeader>[0]['type']) =>
      render(
        <ChatHeader
          title="Nearby"
          actionLabel="Action"
          onAction={onAction}
          type={type}
        />,
      );
    const icons = (tree: ReturnType<typeof create>) =>
      tree.root.findAllByType(Icon).map(i => i.props.name);
    expect(icons(header())).toEqual(['nameLogo', 'menuDot']);
    expect(icons(render(<ChatHeader title="Nearby" />))).toEqual(['nameLogo']);
    expect(icons(header('focusPortrait'))).toEqual(['nameLogo', 'chevronDown']);
    const strip = header('focusLandscapeCollapsed');
    expect(icons(strip)).toEqual(['chevronLeft']);
    expect(text(strip)).not.toContain('Nearby');
    act(() =>
      strip.root.findByProps({ accessibilityLabel: 'Action' }).props.onPress(),
    );
    expect(onAction).toHaveBeenCalled();
  });

  it('MentionList marks the selected row and reports the picked index', () => {
    const onSelect = jest.fn();
    const tree = render(
      <MentionList
        items={[{ name: 'Ana' }, { name: 'Bob', tag: '#1a2b' }]}
        selected={1}
        onSelect={onSelect}
      />,
    );
    const bob = tree.root.findByProps({ accessibilityLabel: 'Bob#1a2b' });
    expect(bob.props.accessibilityState).toEqual({ selected: true });
    act(() => bob.props.onPress());
    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it('CommandList marks the selected row and reports the picked index', () => {
    const onSelect = jest.fn();
    const tree = render(
      <CommandList
        items={['/goto', '/help']}
        selected={1}
        onSelect={onSelect}
      />,
    );
    const help = tree.root.findByProps({ accessibilityLabel: '/help' });
    expect(help.props.accessibilityState).toEqual({ selected: true });
    act(() => help.props.onPress());
    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it('EmoteName cuts names longer than 24 characters', () => {
    const exact = 'a'.repeat(EMOTE_NAME_MAX);
    expect(text(render(<EmoteName name={exact} rarity="epic" />))).toContain(
      `"${exact}"`,
    );
    expect(
      text(render(<EmoteName name={`${exact}bcd`} rarity="epic" />)),
    ).toContain(`"${exact}…"`);
  });

  it('LoaderBar clamps progress and fills that share of the track', () => {
    const bar = (progress: number) => {
      const tree = render(<LoaderBar progress={progress} label="Loading" />);
      const track = tree.root.findByProps({ accessibilityRole: 'progressbar' });
      const fill = StyleSheet.flatten(track.props.children[1].props.style);
      return { now: track.props.accessibilityValue.now, width: fill.width };
    };
    expect(bar(0.25)).toEqual({ now: 25, width: '25%' });
    expect(bar(2)).toEqual({ now: 100, width: '100%' });
    expect(bar(-1)).toEqual({ now: 0, width: '0%' });
  });
});

describe('Credits', () => {
  it('Accordion shows the answer only while expanded and toggles on a tap', () => {
    const onToggle = jest.fn();
    const row = (expanded: boolean) =>
      render(
        <Accordion
          question="What are Credits?"
          answer="A digital in-app utility."
          expanded={expanded}
          onToggle={onToggle}
        />,
      );
    expect(text(row(false))).not.toContain('A digital in-app utility.');
    const open = row(true);
    expect(text(open)).toContain('A digital in-app utility.');
    act(() => pressable(open, 'What are Credits?').props.onPress());
    expect(onToggle).toHaveBeenCalled();
  });

  it('CreditsPack shows the amount and buys from the price button', () => {
    const onPress = jest.fn();
    const tree = render(
      <CreditsPack
        amount="260"
        price="$24.99"
        image="large"
        onPress={onPress}
      />,
    );
    expect(text(tree)).toContain('"260"');
    act(() => pressable(tree, '$24.99').props.onPress());
    expect(onPress).toHaveBeenCalled();
  });
});

describe('ActionSquareButton', () => {
  it('presses with its label', () => {
    const onPress = jest.fn();
    const tree = render(
      <ActionSquareButton icon="share" label="Share" onPress={onPress} />,
    );
    act(() => pressable(tree, 'Share').props.onPress());
    expect(onPress).toHaveBeenCalled();
  });
});

describe('Tags and Chip', () => {
  it('renders each event time kind and the live player count', () => {
    const live = text(
      render(<EventTimeTag kind="live" label="Live" players={12} />),
    );
    expect(live).toContain('Live');
    expect(live).toContain('12');
    expect(
      text(render(<EventTimeTag kind="startingSoon" label="In 5 mins" />)),
    ).toContain('In 5 mins');
    expect(text(render(<EventTimeTag kind="date" label="Nov 12" />))).toContain(
      'Nov 12',
    );
    expect(
      text(render(<EventBadge type="featured" label="Featured" />)),
    ).toContain('Featured');
  });

  it('Chip presses and removes', () => {
    const onPress = jest.fn();
    const onRemove = jest.fn();
    const tree = render(
      <Chip
        label="Instagram"
        icon="link"
        onPress={onPress}
        onRemove={onRemove}
      />,
    );
    act(() => pressable(tree, 'Instagram').props.onPress());
    act(() => pressable(tree, 'Remove Instagram').props.onPress());
    expect(onPress).toHaveBeenCalled();
    expect(onRemove).toHaveBeenCalled();
  });
});

describe('ProgressBar', () => {
  it('clamps the fill and exposes progress', () => {
    const tree = render(<ProgressBar value={1.5} label="Cache" />);
    const node = tree.root.findAllByProps({
      accessibilityRole: 'progressbar',
    })[0];
    expect(node.props.accessibilityValue).toMatchObject({
      min: 0,
      max: 100,
      now: 100,
    });
  });
});

describe('Skeleton and EmptyState', () => {
  it('Skeleton renders and unmounts cleanly', () => {
    const tree = render(<Skeleton width={100} height={20} />);
    expect(tree.toJSON()).not.toBeNull();
    act(() => tree.unmount());
  });

  it('EmptyState shows copy and an action', () => {
    const onPress = jest.fn();
    const tree = render(
      <EmptyState
        icon="wifiOff"
        title="Connection lost"
        body="Try again"
        actionLabel="RETRY"
        onAction={onPress}
      />,
    );
    expect(text(tree)).toContain('Connection lost');
    act(() => pressable(tree, 'RETRY').props.onPress());
    expect(onPress).toHaveBeenCalled();
  });

  it('EmptyState renders text-only and small without an icon badge', () => {
    const tree = render(<EmptyState size="sm" title="No friends yet" />);
    expect(text(tree)).toContain('No friends yet');
    act(() => tree.unmount());
  });

  it('RarityLabel shows the label it is given', () => {
    const tree = render(<RarityLabel rarity="legendary" label="Legendary" />);
    expect(text(tree)).toContain('Legendary');
    act(() => tree.unmount());
  });
});

describe('Badges', () => {
  const art = { uri: 'https://example.com/badge.png' };

  it('BadgeDCL shows the bar with progress, else the date', () => {
    const withBar = render(
      <BadgeDCL image={art} name="Traveler bronze" progress={0.4} />,
    );
    expect(withBar.root.findAllByType(BadgeBar).length).toBe(1);
    act(() => withBar.unmount());
    const withDate = render(
      <BadgeDCL image={art} name="Traveler bronze" date="Jan. 2024" />,
    );
    expect(withDate.root.findAllByType(BadgeBar).length).toBe(0);
    expect(text(withDate)).toContain('Jan. 2024');
    act(() => withDate.unmount());
  });

  it('BadgeDCL marks the selected badge and presses', () => {
    const onPress = jest.fn();
    const tree = render(
      <BadgeDCL
        image={art}
        name="Traveler bronze"
        state="selected"
        onPress={onPress}
      />,
    );
    const node = pressable(tree, 'Traveler bronze');
    expect(node.props.accessibilityState).toMatchObject({ selected: true });
    act(() => node.props.onPress());
    expect(onPress).toHaveBeenCalled();
    act(() => tree.unmount());
  });

  it('BadgeBar clamps its value', () => {
    const tree = render(<BadgeBar value={1.5} />);
    expect(
      tree.root.findByProps({ accessibilityRole: 'progressbar' }).props
        .accessibilityValue,
    ).toMatchObject({ now: 100 });
    act(() => tree.unmount());
  });

  it('BadgeProfileRow is the empty plus slot without an image', () => {
    const tree = render(<BadgeProfileRow />);
    expect(tree.root.findAllByType(ItemCard).length).toBe(1);
    act(() => tree.unmount());
  });
});

describe('LinkRow, Alert and Notification', () => {
  it('LinkRow presses and marks selection', () => {
    const onPress = jest.fn();
    const tree = render(
      <LinkRow label="Privacy Policy" external selected onPress={onPress} />,
    );
    const node = pressable(tree, 'Privacy Policy');
    expect(node.props.accessibilityRole).toBe('link');
    expect(node.props.accessibilityState).toMatchObject({ selected: true });
    act(() => node.props.onPress());
    expect(onPress).toHaveBeenCalled();
  });

  it('Alert shows the bold lead before its message', () => {
    const tree = render(
      <Alert lead="Reward claim failed." message="Try again." />,
    );
    expect(text(tree)).toContain('Reward claim failed.');
    expect(text(tree)).toContain('Try again.');
    expect(
      tree.root.findAllByProps({ accessibilityRole: 'alert' }).length,
    ).toBeGreaterThan(0);
    act(() => tree.unmount());
  });

  it('Notification runs its action', () => {
    const onAction = jest.fn();
    const tree = render(
      <Notification
        title="Unlock the full experience"
        body="Add email to play across mobile and desktop."
        actionLabel="Add email"
        onAction={onAction}
      />,
    );
    expect(text(tree)).toContain('Unlock the full experience');
    act(() => pressable(tree, 'Add email').props.onPress());
    expect(onAction).toHaveBeenCalled();
    act(() => tree.unmount());
  });
});

// `onScroll` is an Animated.event: its handler runs the listener with the scroll offset.
const liveScroll = (scroller: ReactTestInstance) => {
  const { onScroll } = scroller.props;
  return typeof onScroll === 'function' ? onScroll : onScroll.__getHandler();
};

describe('PageDots and SnapCarousel', () => {
  it('PageDots marks the active dot', () => {
    const tree = render(<PageDots count={3} index={1} />);
    const dots = tree.root.findAll(
      n =>
        typeof n.type === 'string' &&
        n.props.accessibilityState?.selected === true,
    );
    expect(dots).toHaveLength(1);
  });

  it('PageDots round keeps the active dot the same size', () => {
    const tree = render(<PageDots round count={3} index={0} />);
    const active = tree.root.findAll(
      n =>
        typeof n.type === 'string' &&
        n.props.accessibilityState?.selected === true,
    )[0];
    const [base, override] = active.props.style;
    expect(override.width).toBeUndefined();
    expect(override.backgroundColor).not.toBe(base.backgroundColor);
  });

  it('indexFromOffset rounds to the nearest item and clamps', () => {
    expect(indexFromOffset(0, 100, 10, 3)).toBe(0);
    expect(indexFromOffset(115, 100, 10, 3)).toBe(1);
    expect(indexFromOffset(900, 100, 10, 3)).toBe(2);
    expect(indexFromOffset(-30, 100, 10, 3)).toBe(0);
  });

  it('SnapCarousel renders items and reports index changes', () => {
    const onIndexChange = jest.fn();
    const tree = render(
      <SnapCarousel
        data={['a', 'b', 'c']}
        itemWidth={100}
        gap={u(10)}
        keyOf={x => x}
        renderItem={x => <Text>{`item-${x}`}</Text>}
        onIndexChange={onIndexChange}
      />,
    );
    expect(text(tree)).toContain('item-c');
    const scroller = tree.root.findAll(
      n => typeof n.props.snapToInterval === 'number',
    )[0];
    act(() =>
      scroller.props.onMomentumScrollEnd({
        nativeEvent: { contentOffset: { x: 110 * SCALE } },
      }),
    );
    expect(onIndexChange).toHaveBeenCalledWith(1);
  });

  it('SnapCarousel reports the scroll index while scrolling, before it settles', () => {
    const onIndexChange = jest.fn();
    const onScrollIndex = jest.fn();
    const tree = render(
      <SnapCarousel
        data={['a', 'b', 'c']}
        itemWidth={100}
        gap={u(10)}
        keyOf={x => x}
        renderItem={x => <Text>{`item-${x}`}</Text>}
        onIndexChange={onIndexChange}
        onScrollIndex={onScrollIndex}
      />,
    );
    const scroller = tree.root.findAll(
      n => typeof n.props.snapToInterval === 'number',
    )[0];
    const scrollTo = (x: number) =>
      act(() =>
        liveScroll(scroller)({
          nativeEvent: { contentOffset: { x: x * SCALE } },
        }),
      );
    scrollTo(40);
    expect(onScrollIndex).not.toHaveBeenCalled();
    scrollTo(60);
    expect(onScrollIndex).toHaveBeenLastCalledWith(1);
    scrollTo(70);
    expect(onScrollIndex).toHaveBeenCalledTimes(1);
    scrollTo(10);
    expect(onScrollIndex).toHaveBeenLastCalledWith(0);
    expect(onIndexChange).not.toHaveBeenCalled();
  });

  it('a looped SnapCarousel follows the scroll with the logical index', () => {
    const onIndexChange = jest.fn();
    const onScrollIndex = jest.fn();
    const tree = render(
      <SnapCarousel
        loop
        data={['a', 'b', 'c']}
        itemWidth={100}
        gap={u(10)}
        keyOf={x => x}
        renderItem={x => <Text>{`item-${x}`}</Text>}
        onIndexChange={onIndexChange}
        onScrollIndex={onScrollIndex}
      />,
    );
    const scroller = tree.root.findAll(
      n => typeof n.props.snapToInterval === 'number',
    )[0];
    // On the middle copy the first item rests at 3 steps; a bit past half a step goes to the next.
    act(() =>
      liveScroll(scroller)({
        nativeEvent: { contentOffset: { x: (3 * 110 + 60) * SCALE } },
      }),
    );
    expect(onScrollIndex).toHaveBeenLastCalledWith(1);
    expect(onIndexChange).not.toHaveBeenCalled();
  });

  it('SnapCarousel loops over three copies and reports the logical index', () => {
    const onIndexChange = jest.fn();
    const tree = render(
      <SnapCarousel
        loop
        data={['a', 'b', 'c']}
        itemWidth={100}
        gap={u(10)}
        keyOf={x => x}
        renderItem={x => <Text>{`item-${x}`}</Text>}
        onIndexChange={onIndexChange}
      />,
    );
    expect(text(tree).match(/item-a/g)).toHaveLength(3);
    const scroller = tree.root.findAll(
      n => typeof n.props.snapToInterval === 'number',
    )[0];
    act(() =>
      scroller.props.onMomentumScrollEnd({
        nativeEvent: { contentOffset: { x: 7 * 110 * SCALE } },
      }),
    );
    expect(onIndexChange).toHaveBeenCalledWith(1);
  });

  it('SnapCarousel advances by itself and holds while dragged', () => {
    jest.useFakeTimers();
    const onIndexChange = jest.fn();
    const tree = render(
      <SnapCarousel
        loop
        autoPlayMs={3000}
        data={['a', 'b', 'c']}
        itemWidth={100}
        gap={u(10)}
        keyOf={x => x}
        renderItem={x => <Text>{`item-${x}`}</Text>}
        onIndexChange={onIndexChange}
      />,
    );
    const scroller = tree.root.findAll(
      n => typeof n.props.snapToInterval === 'number',
    )[0];
    act(() => scroller.props.onScrollBeginDrag());
    act(() => {
      jest.advanceTimersByTime(10000);
    });
    expect(onIndexChange).not.toHaveBeenCalled();
    act(() => scroller.props.onScrollEndDrag());
    act(() => {
      jest.advanceTimersByTime(3500);
    });
    act(() => {
      jest.advanceTimersByTime(600);
    });
    expect(onIndexChange).toHaveBeenCalledWith(1);
    act(() => tree.unmount());
    jest.useRealTimers();
  });
});

describe('demo props', () => {
  it('defines one entry per new component', () => {
    for (const key of [
      'Switch',
      'Slider',
      'Dropdown',
      'TextField',
      'SearchField',
      'Dialog',
      'Toast',
      'BottomSheet',
      'Skeleton',
      'EmptyState',
      'EventTimeTag',
      'EventBadge',
      'Checkbox',
      'Header',
      'Chip',
      'ProgressBar',
      'SectionCollapsible',
      'LinkRow',
      'Alert',
      'Notification',
      'BadgeDCL',
      'ChatMessage',
      'ChatHeader',
      'ChatBox',
      'MentionList',
      'CommandList',
      'SendButton',
      'EmoteName',
      'LoaderBar',
      'Accordion',
      'CreditsPack',
      'InputChat',
      'PageDots',
      'SnapCarousel',
      'HudCircleButton',
      'ActionSquareButton',
    ]) {
      expect(demos).toHaveProperty(key);
    }
  });
});

describe('ProfileCard', () => {
  it('draws the NAME tile and the credits price', () => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <ProfileCard
          type="name"
          title="NAME"
          name="Name"
          nameSuffix="DCL.ETH"
          price="0"
        />,
      );
    });
    const out = JSON.stringify(tree.toJSON());
    for (const s of ['NAME', 'Name', 'DCL.ETH', '"0"']) {
      expect(out).toContain(s);
    }
    act(() => tree.unmount());
  });
});

describe('Sheet', () => {
  it('pins the footer under a hug body and drops it when collapsed', () => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <Sheet footer={<Text>Next</Text>}>
          <Text>Body</Text>
        </Sheet>,
      );
    });
    expect(JSON.stringify(tree.toJSON())).toContain('Next');
    act(() =>
      tree.update(<Sheet height="collapsed" footer={<Text>Next</Text>} />),
    );
    expect(JSON.stringify(tree.toJSON())).not.toContain('Next');
    act(() => tree.unmount());
  });
});

describe('Tooltip', () => {
  it('draws the arrow, on one line, only when a side is given', () => {
    const plain = render(<Tooltip text="Tap Chat to talk with others" />);
    expect(text(plain)).toContain('Tap Chat to talk with others');
    expect(plain.root.findAllByType(Path)).toHaveLength(0);
    act(() => plain.unmount());
    const left = render(<Tooltip arrow="left" text="Chat" />);
    expect(left.root.findAllByType(Path)).toHaveLength(1);
    expect(left.root.findByType(Text).props.numberOfLines).toBe(1);
    act(() => left.unmount());
  });

  it('draws the Figma arrow (11.46 x 22.92 px) in the body fill, sunk into the body', () => {
    const left = render(<Tooltip arrow="left" text="Chat" />);
    const svg = left.root.findByType(Svg);
    expect(svg.props.width).toBeCloseTo(u(5.73) + u(0.5), 2);
    expect(svg.props.height).toBeCloseTo(u(11.46), 1);
    const body = StyleSheet.flatten(
      left.root.findAllByType(View)[0].props.style,
    ).backgroundColor;
    expect(left.root.findByType(Path).props.fill).toBe(body);
    expect(left.root.findByType(Rect).props.fill).toBe(body);
    expect(StyleSheet.flatten(svg.props.style).overflow).toBeUndefined();
    act(() => left.unmount());
  });

  it('keeps the seam strip on the body side and inside the Svg box', () => {
    const strip = (arrow: 'left' | 'right' | 'top' | 'bottom') => {
      const t = render(<Tooltip arrow={arrow} text="Chat" />);
      const svg = t.root.findByType(Svg).props;
      const rect = t.root.findByType(Rect).props;
      act(() => t.unmount());
      return { svg, rect };
    };
    const left = strip('left');
    expect(left.rect.x).toBeCloseTo(u(5.73), 2);
    expect(left.rect.width).toBeCloseTo(u(0.5), 2);
    expect(left.rect.x + left.rect.width).toBeLessThanOrEqual(
      left.svg.width + 1e-6,
    );
    const right = strip('right');
    expect(right.rect.x).toBeCloseTo(0, 2);
    expect(right.rect.width).toBeCloseTo(u(0.5), 2);
    const top = strip('top');
    expect(top.rect.y).toBeCloseTo(u(5.73), 2);
    expect(top.rect.height).toBeCloseTo(u(0.5), 2);
    expect(top.svg.height).toBeCloseTo(u(5.73) + u(0.5), 2);
    const bottom = strip('bottom');
    expect(bottom.rect.y).toBeCloseTo(0, 2);
    expect(bottom.rect.height).toBeCloseTo(u(0.5), 2);
  });

  it('takes the font from size: small by default without arrow, large with one', () => {
    const variant = (el: ReactElement) =>
      render(el).root.findByType(AppText).props.variant;
    expect(variant(<Tooltip text="Hi" />)).toBe('Tooltip/Long');
    expect(variant(<Tooltip text="Hi" arrow="left" />)).toBe('Tooltip/Short');
    expect(variant(<Tooltip text="Hi" size="large" />)).toBe('Tooltip/Short');
    expect(variant(<Tooltip text="Hi" arrow="top" size="small" />)).toBe(
      'Tooltip/Long',
    );
  });
});

describe('DS image pieces', () => {
  it('ImageNotFound draws the crossed-image glyph at the given size', () => {
    const tree = render(<ImageNotFound iconSize={20} />);
    const icon = tree.root.findByType(Icon);
    expect(icon.props.name).toBe('imageOff');
    expect(icon.props.size).toBe(20);
    act(() => tree.unmount());
  });

  it('LogoLoader is a labelled progressbar', () => {
    const tree = render(<LogoLoader accessibilityLabel="Loading" />);
    expect(
      tree.root.findAllByProps({
        accessibilityRole: 'progressbar',
        accessibilityLabel: 'Loading',
      }).length,
    ).toBeGreaterThan(0);
    act(() => tree.unmount());
  });

  it('AvatarBackground renders the spotlight image', () => {
    const tree = render(<AvatarBackground />);
    expect(text(tree)).toContain('avatar-background');
    act(() => tree.unmount());
  });
});
