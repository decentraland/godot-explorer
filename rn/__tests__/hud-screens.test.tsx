import { ReactElement } from 'react';
import { Keyboard, StyleSheet, TextInput } from 'react-native';
import { ChatMessage, CommandList, u } from '@dcl/ui-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { setCoreForTests } from '../src/core';
import { resetCoreEventsForTests } from '../src/core/events';
import { createMockCore } from '../src/core/mock';
import { createMockBus } from '../src/core/mock/emitter';
import { Control, State } from '../src/core/native';
import { ChatRow } from '../src/hud/ChatRow';
import { Hud } from '../src/hud/Hud';
import { setHudApi } from '../src/hud/activeApi';
import { HudApi, coreHudApi } from '../src/hud/hudApi';
import {
  emitIntent,
  onIntent,
  setMenuOpen,
  setUiHidden,
} from '../src/hud/hudSignals';
import { MOCK_PROFILES } from '../src/hud/mockProfiles';
import {
  closeMenu,
  openMenu,
  resetDrawerForTests,
} from '../src/menu/drawerState';
import { setSettingsApi } from '../src/settings/api';
import { createMockApi } from '../src/settings/mockApi';
import { LoadingCover } from '../src/world/LoadingCover';
import { WorldScreen } from '../src/world/WorldScreen';
import { destinationOf, enterPlace } from '../src/world/enterPlace';
import { mainRealm } from '../src/discover/api';
import { TIPS } from '../src/world/loadingModel';
import * as places from '../src/social/places';
import { mockUrls } from '../src/core/mock/gates';
import { t } from '../src/i18n';
import type { HudEvent } from '../src/hud/types';

const metrics = {
  frame: { x: 0, y: 0, width: 800, height: 360 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const mounted: ReactTestRenderer[] = [];

function mount(node: ReactElement): ReactTestRenderer {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>,
    );
  });
  mounted.push(tree);
  return tree;
}

const text = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON());
const noop = () => {};
/** The typing chat's input (the open chat's field is a read-only button). */
const chatInput = (tree: ReactTestRenderer) =>
  tree.root.findAll(n => n.type === TextInput && n.props.editable !== false);

/** Presses the nearest pressable ancestor of the node showing `label`. */
function pressText(tree: ReactTestRenderer, label: string) {
  let node = tree.root.findAll(n => n.props.children === label)[0];
  while (node && typeof node.props.onPress !== 'function') {
    node = node.parent as typeof node;
  }
  node.props.onPress();
}
const progress = { loaded: 3, total: 584, mbps: 0.1, percent: 10 };

afterEach(() => {
  act(() => mounted.splice(0).forEach(tree => tree.unmount()));
  resetDrawerForTests();
  setMenuOpen(false);
  setUiHidden(false);
  setSettingsApi(null);
});

type Sent = Parameters<HudApi['send']>[0];

function fakeApi(events: HudEvent[] = []): {
  api: HudApi;
  sent: Sent[];
  emit: (e: HudEvent) => void;
} {
  const sent: Sent[] = [];
  const listeners = new Set<(e: HudEvent) => void>();
  const api: HudApi = {
    ...coreHudApi,
    subscribe(listener) {
      listeners.add(listener);
      events.forEach(listener);
      return () => listeners.delete(listener);
    },
    send: command => sent.push(command),
    enterWorld: noop,
    ownProfile: async () => MOCK_PROFILES[0],
    resolveProfile: async address =>
      MOCK_PROFILES.find(p => p.address === address) ?? MOCK_PROFILES[1],
    nearby: async () => MOCK_PROFILES.slice(1),
  };
  return { api, sent, emit: e => listeners.forEach(l => l(e)) };
}

const chat = (
  message: string,
  address = MOCK_PROFILES[1].address,
): HudEvent => ({
  type: 'chat',
  data: { address, message, timestamp: 1 },
});

describe('LoadingCover', () => {
  const base = { progress, onClose: noop, onReload: noop, onStartAnyway: noop };

  it('shows title, creator, tip, progress text and percent', () => {
    const tree = mount(
      <LoadingCover
        {...base}
        phase="loading"
        tip={TIPS[0]}
        place={{ title: 'Genesis Plaza', creator: 'Decentraland Foundation' }}
      />,
    );
    const out = text(tree);
    expect(out).toContain('Genesis Plaza');
    expect(out).toContain('Decentraland Foundation');
    expect(out).toContain('Tap the Emote icon to open the Emote Wheel.');
    expect(out).not.toContain('Tip:');
    expect(out).toContain('03/584 resources at 0.10 mb/s');
    expect(out).toContain('10%');
  });

  it('keeps the tips where they are whether the title takes one line or two', () => {
    const column = (title: string) => {
      const tree = mount(
        <LoadingCover
          {...base}
          phase="loading"
          tip={TIPS[0]}
          place={{ title, creator: 'Decentraland Foundation' }}
        />,
      );
      const box = tree.root.findAll(
        n =>
          typeof n.type === 'string' &&
          StyleSheet.flatten(n.props.style)?.height === u(212),
      )[0];
      const style = StyleSheet.flatten(box.props.style);
      const last = box.children.filter(c => typeof c !== 'string').at(-1) as {
        findAll: (f: (n: { props: { children?: unknown } }) => boolean) => {
          props: { children?: unknown };
        }[];
      };
      const tipAtBottom = last
        .findAll(n => typeof n.props.children === 'string')
        .map(n => n.props.children)
        .join(' ');
      return { style, tipAtBottom };
    };
    const one = column('Genesis Plaza');
    const two = column('Genesis\nPlaza');
    // Figma's Content is 424 px (212 dp) tall in both frames; the tips are its last child.
    expect(one.style).toEqual(two.style);
    expect(one.style).toMatchObject({
      height: u(212),
      justifyContent: 'space-between',
    });
    expect(one.tipAtBottom).toContain('Tap the Emote icon');
    expect(two.tipAtBottom).toContain('Tap the Emote icon');
    expect(one.tipAtBottom).not.toContain('Genesis');
  });

  it('renders each tip with its own text', () => {
    for (const tip of TIPS) {
      const tree = mount(<LoadingCover {...base} phase="loading" tip={tip} />);
      expect(text(tree)).toContain(t(tip.key));
    }
  });

  it('falls back to the pre-data title and rotates tips', () => {
    jest.useFakeTimers();
    const tree = mount(<LoadingCover {...base} phase="loading" startTip={0} />);
    expect(text(tree)).toContain('Enjoy your Experience');
    expect(text(tree)).toContain('Emote Wheel');
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(text(tree)).toContain('Add friends');
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(text(tree)).toContain('Open the chat');
    jest.useRealTimers();
  });

  it('calls onClose from the X', () => {
    const onClose = jest.fn();
    const tree = mount(
      <LoadingCover {...base} onClose={onClose} phase="loading" />,
    );
    act(() =>
      tree.root
        .findByProps({ accessibilityLabel: 'Cancel loading' })
        .props.onPress(),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the slow and failed dialogs with their actions', () => {
    const onStartAnyway = jest.fn();
    const slow = mount(
      <LoadingCover {...base} onStartAnyway={onStartAnyway} phase="slow" />,
    );
    expect(text(slow)).toContain('Loading is taking longer than expected');
    expect(text(slow)).toContain('START ANYWAY');
    const failed = mount(<LoadingCover {...base} phase="failed" />);
    expect(text(failed)).toContain('TRY AGAIN');
  });

  it('fades out and unmounts when finished', () => {
    jest.useFakeTimers();
    const onGone = jest.fn();
    const tree = mount(
      <LoadingCover {...base} onGone={onGone} phase="loading" />,
    );
    act(() => {
      tree.update(
        <SafeAreaProvider initialMetrics={metrics}>
          <LoadingCover {...base} onGone={onGone} phase="finished" />
        </SafeAreaProvider>,
      );
    });
    act(() => {
      jest.advanceTimersByTime(600);
    });
    expect(onGone).toHaveBeenCalled();
    // Gone, it stays mounted under the world: the tip rotation must not keep it re-rendering.
    act(() => {
      jest.advanceTimersByTime(20_000);
    });
    expect(jest.getTimerCount()).toBe(0);
    jest.useRealTimers();
  });
});

describe('ChatRow', () => {
  const ctx = { names: ['Clara#1f0a'], myName: 'Mateo' };
  const line = {
    id: '1',
    address: MOCK_PROFILES[1].address,
    message: 'see 12,45 and https://decentraland.org',
    timestamp: 1,
  };

  it('renders sender, tag and tappable links', () => {
    const onLink = jest.fn();
    const tree = mount(
      <ChatRow
        line={line}
        profile={MOCK_PROFILES[1]}
        ctx={ctx}
        context="chatOpen"
        onLink={onLink}
      />,
    );
    expect(text(tree)).toContain('Clara');
    expect(text(tree)).toContain('#1f0a');
    const coord = tree.root.findAll(
      n => n.props.onPress && n.props.children === '12,45',
    )[0];
    act(() => coord.props.onPress());
    expect(onLink).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'coord', value: '12,45' }),
    );
  });

  it('draws the @name of a user no loaded profile names as a mention part, and the bubble as default', () => {
    const tree = mount(
      <ChatRow
        line={{ ...line, message: 'hi @KaelStarfall#0dc1' }}
        profile={MOCK_PROFILES[1]}
        ctx={{ names: [], myName: undefined }}
        context="chatOpen"
      />,
    );
    const props = tree.root.findByType(ChatMessage).props;
    expect(props.type).toBe('default');
    expect(props.message).toEqual([
      { text: 'hi ' },
      expect.objectContaining({ text: '@KaelStarfall#0dc1', kind: 'mention' }),
    ]);
  });

  it('gives the bubble the mention look when the mention is me', () => {
    const tree = mount(
      <ChatRow
        line={{ ...line, message: 'hi @KaelStarfall#0dc1' }}
        profile={MOCK_PROFILES[1]}
        ctx={{ names: [], myName: 'KaelStarfall#0dc1' }}
        context="chatOpen"
      />,
    );
    expect(tree.root.findByType(ChatMessage).props.type).toBe('mention');
  });

  it('opens the sender profile from the name only, never from the message or a system line', () => {
    const onProfile = jest.fn();
    const tree = mount(
      <ChatRow
        line={line}
        profile={MOCK_PROFILES[1]}
        ctx={ctx}
        context="chatOpen"
        onProfile={onProfile}
      />,
    );
    const name = tree.root.findAll(
      n => n.props.onPress && n.props.children === MOCK_PROFILES[1].name,
    )[0];
    act(() => name.props.onPress());
    expect(onProfile).toHaveBeenCalledTimes(1);
    const body = tree.root.findAll(
      n =>
        typeof n.props.children === 'string' &&
        n.props.children.startsWith('see '),
    );
    expect(body.every(n => !n.props.onPress)).toBe(true);

    const system = mount(
      <ChatRow
        line={{ id: 's', address: 'system', message: 'hi', timestamp: 1 }}
        ctx={ctx}
        context="chatOpen"
        onProfile={onProfile}
      />,
    );
    expect(system.root.findAll(n => n.props.onPress)).toHaveLength(0);
  });

  it('shortens long text in notification mode', () => {
    const long = { ...line, message: 'a'.repeat(120) };
    expect(
      text(mount(<ChatRow line={long} ctx={ctx} context="inGame" reduce />)),
    ).toContain(`${'a'.repeat(80)}...`);
  });

  it('draws each system kind as its Chat/Message type, without a sender', () => {
    const types = (['info', 'error', 'success'] as const).map(kind => {
      const tree = mount(
        <ChatRow
          line={{
            id: kind,
            address: 'system',
            message: kind,
            timestamp: 1,
            kind,
          }}
          ctx={ctx}
          context="chatOpen"
        />,
      );
      expect(text(tree)).not.toContain('System');
      return tree.root.findByType(ChatMessage).props.type;
    });
    expect(types).toEqual(['systemInfo', 'systemAlert', 'systemSuccess']);
  });

  it('lists the commands with their examples for the /help reply', () => {
    const tree = mount(
      <ChatRow
        line={{
          id: 'h',
          address: 'system',
          message: '',
          timestamp: 1,
          kind: 'help',
        }}
        ctx={ctx}
        context="chatOpen"
      />,
    );
    expect(text(tree)).toMatch(
      /Available commands.*\/goto.*Travel to a location\..*Example: \/goto 0,0.*\/world.*Travel to a World\..*Example: \/world world-name.*\/reload.*Reload your current scene\./s,
    );
    expect(text(tree)).not.toContain('/help');
  });

  it('marks a message that mentions me and styles every link', () => {
    const tree = mount(
      <ChatRow
        line={{ ...line, message: '@Mateo see 12,45' }}
        profile={MOCK_PROFILES[1]}
        ctx={ctx}
        context="chatOpen"
      />,
    );
    const message = tree.root.findByType(ChatMessage);
    expect(message.props.type).toBe('mention');
    expect(message.props.message).toEqual([
      { text: '@Mateo', kind: 'mention', onPress: undefined },
      { text: ' see ' },
      { text: '12,45', kind: 'link', onPress: undefined },
    ]);
  });
});

describe('Hud', () => {
  it('shows incoming chat as click-through notifications that expire after 6.5 s', async () => {
    jest.useFakeTimers();
    const { api, emit } = fakeApi();
    const tree = mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    await act(async () => emit(chat('hello there')));
    expect(text(tree)).toContain('hello there');
    expect(
      tree.root.findAll(n => n.props.pointerEvents === 'none').length,
    ).toBeGreaterThan(0);
    act(() => {
      jest.advanceTimersByTime(6600);
    });
    expect(text(tree)).not.toContain('hello there');
    jest.useRealTimers();
  });

  const openTyping = async (tree: ReactTestRenderer) => {
    act(() =>
      tree.root.findByProps({ accessibilityLabel: 'Chat' }).props.onPress(),
    );
    act(() =>
      tree.root
        .findByProps({ accessibilityLabel: 'Message Nearby…' })
        .props.onPress(),
    );
    await act(async () => {});
    return chatInput(tree)[0];
  };

  it('opens the chat panel, sends a message and closes with a slash command', async () => {
    const { api, sent, emit } = fakeApi();
    const tree = mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    await act(async () => emit(chat('hi')));
    act(() =>
      tree.root.findByProps({ accessibilityLabel: 'Chat' }).props.onPress(),
    );
    expect(text(tree)).toContain('Nearby');
    expect(text(tree)).toContain('Message Nearby…');
    act(() =>
      tree.root
        .findByProps({ accessibilityLabel: 'Message Nearby…' })
        .props.onPress(),
    );
    await act(async () => {});
    const input = chatInput(tree)[0];
    act(() => input.props.onChangeText('hola'));
    act(() => input.props.onSubmitEditing());
    expect(sent).toContainEqual(new Control.SendChat({ text: 'hola' }));
    expect(sent).toContainEqual(new Control.ChatOpen({ open: true }));
    act(() =>
      tree.root
        .findByProps({ accessibilityLabel: 'Message Nearby…' })
        .props.onPress(),
    );
    await act(async () => {});
    const again = chatInput(tree)[0];
    act(() => again.props.onChangeText('/goto 0,0'));
    act(() => again.props.onSubmitEditing());
    expect(sent).toContainEqual(new Control.SendChat({ text: '/goto 0,0' }));
    expect(text(tree)).not.toContain('Nearby');
  });

  it('closes the keyboard and leaves writing mode after a regular message', async () => {
    setSettingsApi(
      createMockApi({ values: { submit_message_closes_chat: false } }),
    );
    const { api, sent } = fakeApi();
    const tree = mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    act(() =>
      tree.root.findByProps({ accessibilityLabel: 'Chat' }).props.onPress(),
    );
    act(() =>
      tree.root
        .findByProps({ accessibilityLabel: 'Message Nearby…' })
        .props.onPress(),
    );
    await act(async () => {});
    const input = chatInput(tree)[0];
    let inputMounted = false;
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {
      inputMounted = chatInput(tree).length > 0;
    });
    act(() => input.props.onChangeText('hola'));
    act(() => input.props.onSubmitEditing());
    expect(sent).toContainEqual(new Control.SendChat({ text: 'hola' }));
    expect(dismiss).toHaveBeenCalled();
    expect(inputMounted).toBe(true);
    expect(chatInput(tree)).toHaveLength(0);
    expect(text(tree)).toContain('Nearby');
    expect(sent[sent.length - 1]).toEqual(
      new Control.ChatOpen({ open: false }),
    );
    dismiss.mockRestore();
  });

  it('closes the whole chat after a regular message while "Close chat after sending" is on', async () => {
    const settings = createMockApi({
      values: { submit_message_closes_chat: true },
    });
    setSettingsApi(settings);
    const { api, sent } = fakeApi();
    const tree = mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    let inputMounted = false;
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {
      inputMounted = chatInput(tree).length > 0;
    });
    const sendFromChat = async (message: string) => {
      act(() =>
        tree.root.findByProps({ accessibilityLabel: 'Chat' }).props.onPress(),
      );
      act(() =>
        tree.root
          .findByProps({ accessibilityLabel: 'Message Nearby…' })
          .props.onPress(),
      );
      await act(async () => {});
      const input = chatInput(tree)[0];
      act(() => input.props.onChangeText(message));
      inputMounted = false;
      act(() => input.props.onSubmitEditing());
    };

    await sendFromChat('hola');
    expect(sent).toContainEqual(new Control.SendChat({ text: 'hola' }));
    expect(inputMounted).toBe(true);
    expect(text(tree)).not.toContain('Nearby');
    expect(sent[sent.length - 1]).toEqual(
      new Control.ChatOpen({ open: false }),
    );

    await sendFromChat('hola again');
    expect(sent).toContainEqual(new Control.SendChat({ text: 'hola again' }));
    expect(inputMounted).toBe(true);
    expect(text(tree)).not.toContain('Nearby');

    await act(async () => {
      await settings.set('submit_message_closes_chat', false);
      settings.emitChange();
    });
    await sendFromChat('again');
    expect(sent).toContainEqual(new Control.SendChat({ text: 'again' }));
    expect(inputMounted).toBe(true);
    expect(text(tree)).toContain('Nearby');
    dismiss.mockRestore();
  });

  it('closes the keyboard before a slash command closes the chat', async () => {
    const { api } = fakeApi();
    const tree = mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    const input = await openTyping(tree);
    let inputMounted = false;
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {
      inputMounted = chatInput(tree).length > 0;
    });
    act(() => input.props.onChangeText('/goto 52,-52'));
    act(() => input.props.onSubmitEditing());
    expect(dismiss).toHaveBeenCalled();
    expect(inputMounted).toBe(true);
    expect(text(tree)).not.toContain('Nearby');
    dismiss.mockRestore();
  });

  it('answers /help itself with the command list and leaves the chat open', async () => {
    const { api, sent } = fakeApi();
    const tree = mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    const input = await openTyping(tree);
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(noop);
    act(() => input.props.onChangeText('/HELP'));
    act(() => input.props.onSubmitEditing());
    expect(dismiss).toHaveBeenCalled();
    dismiss.mockRestore();
    expect(sent.some(c => c instanceof Control.SendChat)).toBe(false);
    expect(chatInput(tree)).toHaveLength(0);
    expect(text(tree)).toContain('Nearby');
    expect(text(tree)).toContain('Available commands');
    expect(text(tree)).toContain('Example: /world world-name');
  });

  it('suggests the commands while typing a / and fills the picked one', async () => {
    const { api } = fakeApi();
    const tree = mount(
      <Hud
        api={api}
        welcome={false}
        initialUi={{ chat: 'writing', hidden: false, menu: false }}
      />,
    );
    await act(async () => {});
    const type = (value: string) => {
      act(() => chatInput(tree)[0].props.onChangeText(value));
      act(() =>
        chatInput(tree)[0].props.onSelectionChange({
          nativeEvent: {
            selection: { start: value.length, end: value.length },
          },
        }),
      );
    };
    type('/');
    expect(tree.root.findByType(CommandList).props.items).toEqual([
      '/goto',
      '/world',
      '/reload',
      '/help',
    ]);
    type('/W');
    expect(tree.root.findByType(CommandList).props.items).toEqual(['/world']);
    act(() =>
      tree.root.findByProps({ accessibilityLabel: '/world' }).props.onPress(),
    );
    expect(chatInput(tree)[0].props.value).toBe('/world ');
    type('/world genesis');
    expect(tree.root.findAllByType(CommandList)).toHaveLength(0);
    type('hello');
    expect(tree.root.findAllByType(CommandList)).toHaveLength(0);
  });

  it('lowers the keyboard before closing the chat from writing, not from open', async () => {
    const { api } = fakeApi();
    const tree = mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    const press = (label: string) =>
      act(() =>
        tree.root
          .findAllByProps({ accessibilityLabel: label })[0]
          .props.onPress(),
      );
    const startWriting = async () => {
      press('Chat');
      press('Message Nearby…');
      await act(async () => {});
    };
    let inputMounted = false;
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {
      inputMounted = chatInput(tree).length > 0;
    });

    press('Chat');
    press('Close chat');
    expect(dismiss).not.toHaveBeenCalled();

    await startWriting();
    press('Close chat');
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(inputMounted).toBe(true);
    expect(text(tree)).not.toContain('Nearby');

    dismiss.mockClear();
    await startWriting();
    press('Chat');
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(inputMounted).toBe(true);
    dismiss.mockRestore();
  });

  it('suggests mentions while typing an @', async () => {
    const { api } = fakeApi();
    const tree = mount(
      <Hud
        api={api}
        welcome={false}
        initialUi={{
          chat: 'writing',
          hidden: false,
          menu: false,
        }}
      />,
    );
    await act(async () => {});
    const input = chatInput(tree)[0];
    act(() => input.props.onChangeText('hi @cl'));
    act(() =>
      input.props.onSelectionChange({
        nativeEvent: { selection: { start: 6, end: 6 } },
      }),
    );
    expect(text(tree)).toContain('Clara');
    act(() =>
      tree.root
        .findByProps({ accessibilityLabel: 'Clara#1f0a' })
        .props.onPress(),
    );
    expect(chatInput(tree)[0].props.value).toBe('hi @Clara#1f0a ');
  });

  it('asks before opening a tapped link', async () => {
    const { api, sent, emit } = fakeApi();
    const tree = mount(
      <Hud
        api={api}
        welcome={false}
        initialUi={{ chat: 'open', hidden: false, menu: false }}
      />,
    );
    await act(async () => {});
    await act(async () => emit(chat('meet at 10,20')));
    const coord = tree.root.findAll(
      n => n.props.onPress && n.props.children === '10,20',
    )[0];
    act(() => coord.props.onPress());
    expect(text(tree)).toContain('Teleport to 10,20?');
    act(() => pressText(tree, 'JUMP IN'));
    expect(sent).toContainEqual(
      new Control.Teleport({ parcel: { x: 10, y: 20 } }),
    );
  });

  it('opens the Backpack emotes when the engine reports the wheel Edit button', async () => {
    const { api, emit } = fakeApi();
    const heard: unknown[] = [];
    const off = onIntent(i => heard.push(i));
    mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    await act(async () =>
      emit({ type: 'open_backpack', data: { emotes: true } }),
    );
    off();
    expect(heard).toEqual([{ type: 'edit_emotes' }]);
  });

  it('raises intents for the menu button and shows the restore button when hidden', async () => {
    const { api, sent } = fakeApi();
    const heard: unknown[] = [];
    const off = onIntent(i => heard.push(i));
    const tree = mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    act(() =>
      tree.root.findByProps({ accessibilityLabel: 'Menu' }).props.onPress(),
    );
    expect(heard).toEqual([{ type: 'open_menu' }]);
    act(() => setUiHidden(true));
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'Chat' }),
    ).toHaveLength(0);
    expect(sent).toContainEqual(new Control.HideUi({ hidden: true }));
    act(() =>
      tree.root
        .findByProps({ accessibilityLabel: 'Show interface' })
        .props.onPress(),
    );
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'Chat' }).length,
    ).toBeGreaterThan(0);
    act(() => setMenuOpen(true));
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'Chat' }),
    ).toHaveLength(0);
    off();
    emitIntent({ type: 'edit_emotes' });
  });

  it('steps aside while the menu drawer is open (Figma menu-open frames)', async () => {
    const { api } = fakeApi();
    const tree = mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    const buttons = () =>
      tree.root.findAll(
        n =>
          n.props.accessibilityLabel === 'Menu' ||
          n.props.accessibilityLabel === 'Chat',
      ).length;
    expect(buttons()).toBeGreaterThan(0);
    act(() => openMenu('discover'));
    expect(buttons()).toBe(0);
    act(() => closeMenu());
    expect(buttons()).toBeGreaterThan(0);
  });

  it('reports insets to the engine', async () => {
    const { api, sent } = fakeApi();
    mount(<Hud api={api} welcome={false} />);
    await act(async () => {});
    expect(sent.find(c => c.tag === 'SetHudInsets')).toBeDefined();
  });
});

describe('WorldScreen', () => {
  const place = {
    id: 'p',
    title: 'Genesis Plaza',
    creator: 'Decentraland',
    image: '',
    users: 1,
    likeRate: null,
    location: '0,0',
    realm: 'r',
    x: 0,
    y: 0,
  };

  const loading = new State.Loading({
    destination: { realm: undefined, parcel: { x: 0, y: 0 } },
    progress: 0,
    unreachable: false,
  });
  const bus = createMockBus(loading);

  beforeEach(() => {
    bus.setState(loading);
    resetCoreEventsForTests();
    setCoreForTests({
      ...createMockCore(),
      state: bus.state,
      addListener: bus.add,
      removeListener: bus.remove,
    });
  });
  afterEach(() => {
    setHudApi(coreHudApi);
    setCoreForTests(undefined);
    resetCoreEventsForTests();
  });

  it('shows the loading cover first', () => {
    const tree = mount(<WorldScreen place={place} onLeave={noop} />);
    expect(text(tree)).toContain('Genesis Plaza');
    expect(text(tree)).toContain('resources at');
  });

  it('follows the core: progress while loading, the HUD once in the world', async () => {
    const { api, emit } = fakeApi();
    setHudApi(api);
    const tree = mount(<WorldScreen place={place} onLeave={noop} />);
    await act(async () =>
      emit({
        type: 'loading_progress',
        data: { loaded: 412, total: 584, mbps: 3.2, percent: 71 },
      }),
    );
    expect(text(tree)).toContain('412/584 resources at 3.20 mb/s');
    expect(text(tree)).toContain('71%');
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'Chat' }),
    ).toHaveLength(0);
    await act(async () =>
      bus.setState(new State.InWorld({ realm: 'r', parcel: { x: 0, y: 0 } })),
    );
    await act(async () => {});
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'Chat' }).length,
    ).toBeGreaterThan(0);
  });

  it('covers the world again while the engine loads inside it, with the HUD kept under it', async () => {
    const { api, emit } = fakeApi();
    setHudApi(api);
    const tree = mount(<WorldScreen place={place} onLeave={noop} />);
    await act(async () =>
      bus.setState(new State.InWorld({ realm: 'r', parcel: { x: 0, y: 0 } })),
    );
    await act(async () => {});
    await act(async () => emit(chat('hello before the jump')));
    expect(text(tree)).toContain('hello before the jump');

    await act(async () =>
      bus.setState(
        new State.Loading({
          destination: { realm: 'r', parcel: { x: 52, y: -52 } },
          progress: 0,
          unreachable: false,
        }),
      ),
    );
    expect(text(tree)).toContain('resources at');
    // The engine took the player somewhere else: not the place the world was entered at.
    expect(text(tree)).not.toContain('Genesis Plaza');

    await act(async () =>
      bus.setState(
        new State.InWorld({ realm: 'r', parcel: { x: 52, y: -52 } }),
      ),
    );
    await act(async () => {});
    // Not remounted: the chat still has what was said before the load.
    expect(text(tree)).toContain('hello before the jump');
  });

  it('shows the place a load inside the world goes to, once the places service answers', async () => {
    const lookup = jest
      .spyOn(places, 'listedPlace')
      .mockResolvedValue({ ...place, title: 'Wonder Mine', creator: 'Lazaro' });
    const { api } = fakeApi();
    setHudApi(api);
    const tree = mount(<WorldScreen place={place} onLeave={noop} />);
    await act(async () =>
      bus.setState(new State.InWorld({ realm: 'r', parcel: { x: 0, y: 0 } })),
    );
    await act(async () =>
      bus.setState(
        new State.Loading({
          destination: {
            realm: mockUrls().mainRealm,
            parcel: { x: 52, y: -52 },
          },
          progress: 0,
          unreachable: false,
        }),
      ),
    );
    await act(async () => {});
    expect(lookup).toHaveBeenCalledWith({ kind: 'genesis', x: 52, y: -52 });
    expect(text(tree)).toContain('Wonder Mine');
    expect(text(tree)).toContain('Lazaro');
    lookup.mockRestore();
  });

  it('keeps the generic cover when the places service cannot be reached', async () => {
    const lookup = jest
      .spyOn(places, 'listedPlace')
      .mockRejectedValue(new Error('offline'));
    const { api } = fakeApi();
    setHudApi(api);
    const tree = mount(<WorldScreen place={place} onLeave={noop} />);
    await act(async () =>
      bus.setState(new State.InWorld({ realm: 'r', parcel: { x: 0, y: 0 } })),
    );
    await act(async () =>
      bus.setState(
        new State.Loading({
          destination: { realm: mockUrls().mainRealm, parcel: { x: 7, y: 7 } },
          progress: 0,
          unreachable: false,
        }),
      ),
    );
    await act(async () => {});
    expect(lookup).toHaveBeenCalled();
    expect(text(tree)).toContain('Enjoy your Experience');
    lookup.mockRestore();
  });

  it('names the place a jump was asked for from the first frame, never the one it left', async () => {
    const lookup = jest
      .spyOn(places, 'listedPlace')
      .mockReturnValue(new Promise(() => {}));
    const enterWorld = jest.fn();
    setCoreForTests({
      ...createMockCore(),
      state: bus.state,
      addListener: bus.add,
      removeListener: bus.remove,
      enterWorld,
    });
    const { api } = fakeApi();
    setHudApi(api);
    const tree = mount(<WorldScreen place={place} onLeave={noop} />);
    await act(async () =>
      bus.setState(new State.InWorld({ realm: 'r', parcel: { x: 0, y: 0 } })),
    );
    const wonder = {
      ...place,
      id: 'w',
      title: 'Wonder Mine',
      creator: 'Lazaro',
      realm: mainRealm(),
      x: 52,
      y: -52,
    };
    act(() => enterPlace(wonder));
    await act(async () =>
      bus.setState(
        new State.Loading({
          destination: destinationOf(wonder),
          progress: 0,
          unreachable: false,
        }),
      ),
    );
    // The places service has not answered: the title is the one the caller had.
    expect(text(tree)).toContain('Wonder Mine');
    expect(text(tree)).toContain('Lazaro');
    expect(text(tree)).not.toContain('Genesis Plaza');
    expect(text(tree)).not.toContain('Enjoy your Experience');
    lookup.mockRestore();
  });

  it('keeps the cover neutral for a jump that only has coordinates', async () => {
    const lookup = jest
      .spyOn(places, 'listedPlace')
      .mockReturnValue(new Promise(() => {}));
    const { api } = fakeApi();
    setHudApi(api);
    const tree = mount(<WorldScreen place={place} onLeave={noop} />);
    await act(async () =>
      bus.setState(new State.InWorld({ realm: 'r', parcel: { x: 0, y: 0 } })),
    );
    await act(async () =>
      bus.setState(
        new State.Loading({
          destination: { realm: mockUrls().mainRealm, parcel: { x: 9, y: 9 } },
          progress: 0,
          unreachable: false,
        }),
      ),
    );
    expect(text(tree)).not.toContain('Genesis Plaza');
    expect(text(tree)).toContain('Enjoy your Experience');
    lookup.mockRestore();
  });

  it('reloads a load inside the world where the engine was taking the player', async () => {
    jest.useFakeTimers();
    const enterWorld = jest.fn();
    setCoreForTests({
      ...createMockCore(),
      state: bus.state,
      addListener: bus.add,
      removeListener: bus.remove,
      enterWorld,
    });
    const { api } = fakeApi();
    setHudApi(api);
    const tree = mount(<WorldScreen place={place} onLeave={noop} />);
    await act(async () =>
      bus.setState(new State.InWorld({ realm: 'r', parcel: { x: 0, y: 0 } })),
    );
    const away = { realm: 'r', parcel: { x: 52, y: -52 } };
    await act(async () =>
      bus.setState(
        new State.Loading({
          destination: away,
          progress: 0,
          unreachable: false,
        }),
      ),
    );
    act(() => {
      jest.advanceTimersByTime(90_000);
    });
    await act(async () => pressText(tree, 'RELOAD'));
    expect(enterWorld).toHaveBeenCalledWith(away);
    jest.useRealTimers();
  });

  it('offers TRY AGAIN when the place could not be reached, even before the screen was there', async () => {
    const enterWorld = jest.fn();
    setCoreForTests({
      ...createMockCore(),
      state: bus.state,
      addListener: bus.add,
      removeListener: bus.remove,
      enterWorld,
    });
    bus.setState(
      new State.Loading({
        destination: { realm: 'r', parcel: { x: 0, y: 0 } },
        progress: 0,
        unreachable: true,
      }),
    );
    const { api } = fakeApi();
    setHudApi(api);
    const tree = mount(<WorldScreen place={place} onLeave={noop} />);
    await act(async () => {});
    expect(text(tree)).toContain("We couldn't load this place");
    await act(async () => pressText(tree, 'TRY AGAIN'));
    expect(enterWorld).toHaveBeenCalledTimes(1);
  });

  it('offers START ANYWAY after 90 seconds', async () => {
    jest.useFakeTimers();
    const { api } = fakeApi();
    setHudApi(api);
    const tree = mount(<WorldScreen place={place} onLeave={noop} />);
    act(() => {
      jest.advanceTimersByTime(90_000);
    });
    expect(text(tree)).toContain('START ANYWAY');
    await act(async () => pressText(tree, 'START ANYWAY'));
    jest.useRealTimers();
  });
});
