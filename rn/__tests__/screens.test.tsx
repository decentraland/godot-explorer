import { ReactElement } from 'react';
import { BackHandler, Keyboard, NativeModules, Platform } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { HomeTabs } from '../src/app/HomeTabs';
import { NavProvider } from '../src/app/NavProvider';
import { EntryFlow } from '../src/flow/EntryFlow';
import { core } from '../src/core';
import { ColorTarget, Control } from '../src/core/native';

const metrics = {
  frame: { x: 0, y: 0, width: 400, height: 900 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

const mounted: ReactTestRenderer[] = [];

function mount(node: ReactElement): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>,
    );
  });
  mounted.push(renderer);
  return renderer;
}

describe('screens render', () => {
  afterEach(() => {
    act(() => mounted.splice(0).forEach(tree => tree.unmount()));
  });

  beforeEach(() => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  });

  it('shows the connection lost state when the catalog cannot load', async () => {
    const tree = mount(
      <NavProvider>
        <HomeTabs onJumpIn={() => {}} />
      </NavProvider>,
    );
    await act(async () => {});
    expect(JSON.stringify(tree.toJSON())).toContain('Connection lost');
  });

  it('starts the entry flow on the splash screen', () => {
    const tree = mount(<EntryFlow onDone={() => {}} />);
    expect(tree.toJSON()).not.toBeNull();
  });

  it('asks for the notification permission at the Play as Guest tap', async () => {
    const os = Platform.OS;
    Platform.OS = 'android';
    const push = {
      hasPermission: jest.fn().mockResolvedValue(false),
      requestPermission: jest.fn().mockResolvedValue(true),
    };
    NativeModules.DclPush = push;
    jest.useFakeTimers();
    try {
      const tree = mount(<EntryFlow onDone={() => {}} />);
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      await act(async () => {});
      await act(async () =>
        tree.root
          .findByProps({ accessibilityLabel: 'PLAY AS GUEST' })
          .props.onPress(),
      );
      expect(push.requestPermission).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
      Platform.OS = os;
      delete NativeModules.DclPush;
    }
  });

  it('plays as guest again after backing out of Avatar Create', async () => {
    jest.useFakeTimers();
    try {
      const tree = mount(<EntryFlow onDone={() => {}} />);
      const playAsGuest = async () => {
        await act(async () =>
          tree.root
            .findByProps({ accessibilityLabel: 'PLAY AS GUEST' })
            .props.onPress(),
        );
        await act(async () => {
          jest.advanceTimersByTime(500);
        });
        await act(async () => {});
      };
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      await act(async () => {});
      await playAsGuest();
      expect(JSON.stringify(tree.toJSON())).toContain('Choose your look');
      // On a device the avatar hole has opened the preview by now: the state is not `SignedIn`.
      act(() =>
        core().showAvatarPreview({ x: 0, y: 0, width: 10, height: 10 }, false),
      );
      expect(core().state().tag).toBe('AvatarPreview');
      await act(async () =>
        tree.root.findByProps({ accessibilityLabel: 'Back' }).props.onPress(),
      );
      expect(core().state().tag).toBe('SignedOut');
      expect(JSON.stringify(tree.toJSON())).toContain('PLAY AS GUEST');
      await playAsGuest();
      expect(JSON.stringify(tree.toJSON())).toContain('Choose your look');
    } finally {
      jest.useRealTimers();
    }
  });

  it('hardware Back on the first places leaves the new account signed in', async () => {
    if (core().state().tag !== 'SignedOut') {
      act(() => core().signOut());
    }
    const handlers: Array<() => boolean> = [];
    const listen = jest.spyOn(BackHandler, 'addEventListener');
    listen.mockImplementation(((_: string, handler: () => boolean) => {
      handlers.push(handler);
      return { remove: () => handlers.splice(handlers.indexOf(handler), 1) };
    }) as never);
    jest.useFakeTimers();
    try {
      const tree = mount(<EntryFlow onDone={() => {}} />);
      const press = async (label: string) => {
        await act(async () =>
          tree.root.findByProps({ accessibilityLabel: label }).props.onPress(),
        );
        await act(async () => {
          jest.advanceTimersByTime(500);
        });
      };
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      await press('PLAY AS GUEST');
      await press('NEXT');
      await press('Let’s Go');
      expect(core().state().tag).toBe('SignedIn');
      let handled = true;
      act(() => {
        handled = handlers[handlers.length - 1]();
      });
      expect(handled).toBe(false);
      expect(core().state().tag).toBe('SignedIn');
    } finally {
      jest.useRealTimers();
      listen.mockRestore();
      act(() => core().signOut());
    }
  });

  describe('an account that can’t be read', () => {
    const press = (tree: ReactTestRenderer, label: string) =>
      act(async () =>
        tree.root.findByProps({ accessibilityLabel: label }).props.onPress(),
      );
    const shows = (tree: ReactTestRenderer, text: string) =>
      JSON.stringify(tree.toJSON()).includes(text);
    let read: jest.SpyInstance;

    beforeEach(() => {
      jest.useFakeTimers();
      read = jest.spyOn(core(), 'profile');
      read.mockRejectedValue(new Error('offline'));
    });
    afterEach(() => {
      read.mockRestore();
      jest.useRealTimers();
      act(() => core().signOut());
    });

    it('is asked for again at launch, never taken for a new one', async () => {
      if (core().state().tag === 'SignedOut') {
        await act(async () => {
          core().signInGuest();
          jest.advanceTimersByTime(500);
        });
      }
      const onDone = jest.fn();
      const tree = mount(<EntryFlow onDone={onDone} />);
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      expect(shows(tree, 'Connection lost')).toBe(true);
      await press(tree, 'RETRY');
      expect(shows(tree, 'Connection lost')).toBe(true);
      expect(shows(tree, 'PLAY AS GUEST')).toBe(false);
      expect(onDone).not.toHaveBeenCalled();
      read.mockResolvedValue({ name: 'Ana' });
      await press(tree, 'RETRY');
      expect(onDone).toHaveBeenCalledTimes(1);
    });

    it('is asked for again when this device’s guest signs in', async () => {
      if (core().state().tag !== 'SignedOut') {
        act(() => core().signOut());
      }
      const tree = mount(<EntryFlow onDone={() => {}} />);
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      await press(tree, 'PLAY AS GUEST');
      await act(async () => {
        jest.advanceTimersByTime(500);
      });
      expect(shows(tree, 'Connection lost')).toBe(true);
      expect(shows(tree, 'Choose your look')).toBe(false);
      read.mockResolvedValue({ name: 'Ana' });
      await press(tree, 'RETRY');
      expect(shows(tree, 'Connection lost')).toBe(false);
      expect(shows(tree, 'Ana')).toBe(true);
    });
  });

  describe('saving a new account', () => {
    /** The name and the worn items of each save, as they were when it started. */
    const saved: { name: string; wearables: string[] }[] = [];
    const save = jest.fn();
    const worn = () => [...(core().avatarState()?.wearables ?? [])];
    let restore: () => void;
    beforeEach(() => {
      if (core().state().tag !== 'SignedOut') {
        act(() => core().signOut());
      }
      saved.length = 0;
      save.mockReset();
      save.mockResolvedValue(undefined);
      const spy = jest
        .spyOn(core(), 'saveNewProfile')
        .mockImplementation((name: string) => {
          saved.push({ name, wearables: worn() });
          return save();
        });
      restore = () => spy.mockRestore();
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
      restore();
      act(() => core().signOut());
    });

    const settle = () =>
      act(async () => {
        jest.advanceTimersByTime(500);
      });
    const find = (tree: ReactTestRenderer, label: string) => {
      const node = tree.root
        .findAllByProps({ accessibilityLabel: label })
        .filter(found => typeof found.props.onPress === 'function')
        // A dialog is mounted after the screen under it.
        .pop();
      if (!node) {
        throw new Error(`no "${label}"`);
      }
      return node;
    };
    const press = async (tree: ReactTestRenderer, ...labels: string[]) => {
      for (const label of labels) {
        // Not returned: a pending save must not hold `act`.
        await act(async () => {
          find(tree, label).props.onPress();
        });
        await settle();
      }
    };
    const BASE = 'urn:decentraland:off-chain:base-avatars:';
    const HOODIE = `${BASE}green_hoodie`;
    const CAP = `${BASE}cap`;
    const JACKET = `${BASE}red_jacket`;
    const dress = (wearables: string[]) =>
      act(() =>
        core().control(
          new Control.SetLook({
            bodyShape: `${BASE}BaseMale`,
            wearables,
            skin: '#cc9b78',
            hair: '#3c2415',
            eyes: '#38c4d4',
          }),
        ),
      );
    /** Plays as guest up to Avatar Create. The presets are offline in these tests, so what DISCARD
     * leaves on the avatar is what NEXT goes on with. */
    const start = async () => {
      const tree = mount(<EntryFlow onDone={() => {}} />);
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      await press(tree, 'PLAY AS GUEST');
      await act(async () => {
        await core().loadAvatarCatalog();
      });
      // The avatar outlives each test: without this, one starts with what the last one wore.
      dress([HOODIE]);
      expect(worn()).toEqual([HOODIE]);
      return tree;
    };
    const wear = (urn: string) =>
      act(() => core().control(new Control.Equip({ urn })));
    const shows = (tree: ReactTestRenderer, text: string) =>
      JSON.stringify(tree.toJSON()).includes(text);

    it('saves the name with a look that was not edited', async () => {
      const tree = await start();
      dress([JACKET]);
      await press(tree, 'NEXT', 'Let’s Go');
      expect(saved).toEqual([
        { name: expect.stringMatching(/\S/), wearables: [JACKET] },
      ]);
    });

    it('saves the name with the edited look, and only at LET’S GO', async () => {
      const tree = await start();
      await press(tree, 'EDIT');
      wear(CAP);
      await press(tree, 'DONE', 'Yes');
      expect(saved).toEqual([]);
      await press(tree, 'Let’s Go');
      expect(saved).toHaveLength(1);
      expect(saved[0].wearables).toContain(CAP);
    });

    it('saves the look from before the edit after DISCARD, without waiting for the presets', async () => {
      const tree = await start();
      const before = core().avatarState();
      await press(tree, 'EDIT');
      wear(CAP);
      act(() =>
        core().control(
          new Control.SetColor({ target: ColorTarget.Hair, color: '#112233' }),
        ),
      );
      expect(core().avatarState()).not.toEqual(before);
      await press(tree, 'Back');
      // No time passes between DISCARD and NEXT.
      await act(async () => find(tree, 'Discard').props.onPress());
      expect(core().avatarState()).toEqual(before);
      await act(async () => find(tree, 'NEXT').props.onPress());
      await press(tree, 'Let’s Go');
      expect(saved).toHaveLength(1);
      expect(saved[0].wearables).toEqual(before?.wearables);
    });

    it('drops a finished look that is discarded after going back from the name', async () => {
      const tree = await start();
      const before = core().avatarState();
      await press(tree, 'EDIT');
      wear(CAP);
      await press(tree, 'DONE', 'Yes', 'Back');
      expect(worn()).toContain(CAP);
      await press(tree, 'Back', 'Discard');
      expect(core().avatarState()).toEqual(before);
      await press(tree, 'NEXT', 'Let’s Go');
      expect(saved.map(each => each.wearables)).toEqual([before?.wearables]);
    });

    it('waits for the save, once, and can’t go back meanwhile', async () => {
      let finish = () => {};
      save.mockReturnValue(new Promise<void>(resolve => (finish = resolve)));
      const tree = await start();
      await press(tree, 'NEXT', 'Let’s Go', 'Let’s Go', 'Back');
      expect(saved).toHaveLength(1);
      expect(shows(tree, 'Pick your Name')).toBe(true);
      await act(async () => finish());
      await settle();
      expect(shows(tree, 'Pick your Name')).toBe(false);
    });

    it('stays on the name when the save fails, and saves the same name and look again', async () => {
      save.mockRejectedValueOnce(new Error('offline'));
      const tree = await start();
      await press(tree, 'NEXT', 'Let’s Go');
      expect(shows(tree, "Your profile wasn't saved")).toBe(true);
      expect(shows(tree, 'Pick your Name')).toBe(true);
      await press(tree, 'Try again');
      expect(saved).toHaveLength(2);
      expect(saved[1]).toEqual(saved[0]);
      expect(shows(tree, 'Pick your Name')).toBe(false);
    });

    it('can go back after a failed save is cancelled', async () => {
      save.mockRejectedValueOnce(new Error('offline'));
      const tree = await start();
      await press(tree, 'NEXT', 'Let’s Go', 'CANCEL', 'Back');
      expect(shows(tree, 'Choose your look')).toBe(true);
    });
  });

  describe('from Sign In', () => {
    const os = Platform.OS;
    let tree: ReactTestRenderer;
    const press = (label: string) =>
      act(async () =>
        tree.root.findByProps({ accessibilityLabel: label }).props.onPress(),
      );

    beforeEach(async () => {
      if (core().state().tag !== 'SignedOut') {
        act(() => core().signOut());
      }
      jest.useFakeTimers();
      tree = mount(<EntryFlow onDone={() => {}} />);
      await act(async () => {
        jest.advanceTimersByTime(1500);
      });
      await act(async () => {});
      await press('SIGN IN');
    });

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
      Platform.OS = os;
      act(() => core().cancelSignIn());
    });

    it('opens the auth site on its wallet list from Wallet Connect', async () => {
      const signInBrowser = jest.spyOn(core(), 'signInBrowser');
      await press('Wallet Connect');
      expect(signInBrowser).toHaveBeenCalledWith('wallet_connect');
    });

    it('opens the browser when the native wallet module is null, as on iOS', async () => {
      (NativeModules as Record<string, unknown>).DclWalletConnect = null;
      const signInBrowser = jest.spyOn(core(), 'signInBrowser');
      try {
        await press('Wallet Connect');
      } finally {
        delete NativeModules.DclWalletConnect;
      }
      expect(signInBrowser).toHaveBeenCalledWith('wallet_connect');
    });

    describe('with MetaMask on Android', () => {
      let signIn: jest.Mock;
      beforeEach(() => {
        signIn = jest.fn();
        NativeModules.DclWalletConnect = { signIn, cancel: jest.fn() };
      });
      afterEach(() => {
        delete NativeModules.DclWalletConnect;
      });

      it('signs the core message in MetaMask, with no browser', async () => {
        signIn.mockResolvedValue({ address: '0xabc', signature: '0x1b' });
        const signInBrowser = jest.spyOn(core(), 'signInBrowser');
        const complete = jest.spyOn(core(), 'signInWalletComplete');
        await press('Wallet Connect');
        expect(signIn).toHaveBeenCalledWith('Mock message to sign');
        expect(complete).toHaveBeenCalledWith('0xabc', '0x1b');
        expect(signInBrowser).not.toHaveBeenCalled();
      });

      it('says MetaMask is missing when it is not installed', async () => {
        signIn.mockRejectedValue(
          Object.assign(new Error('MetaMask is not installed'), {
            code: 'metamask_missing',
          }),
        );
        await press('Wallet Connect');
        expect(JSON.stringify(tree.toJSON())).toContain(
          'MetaMask is not installed. Install it from the Play Store',
        );
        expect(core().state().tag).toBe('SignedOut');
      });
    });

    it('closes the keyboard before Back leaves a screen', async () => {
      const dismiss = jest.spyOn(Keyboard, 'dismiss');
      await press('Continue with email');
      await press('Back');
      expect(dismiss).toHaveBeenCalled();
    });

    it('releases the email field before the code dialog opens on Android', async () => {
      Platform.OS = 'android';
      const dismiss = jest.spyOn(Keyboard, 'dismiss');
      await press('Continue with email');
      const field = tree.root.findByProps({ placeholder: 'name@email.com' });
      act(() => field.props.onChangeText('qa@example.com'));
      await press('NEXT');
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(dismiss).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(tree.toJSON())).toContain(
        'Enter verification code',
      );
    });
  });
});
