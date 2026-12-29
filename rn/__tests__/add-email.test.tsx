import { Dimensions, Keyboard, Platform, TextInput } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import {
  AddEmailFlow,
  AddEmailSteps,
  AddEmailPreview,
} from '../src/addEmail/AddEmailFlow';
import type {
  AddEmailApi,
  AddEmailError,
  ClaimResult,
} from '../src/addEmail/api';
import {
  closeAddEmail,
  linkedEmail,
  startAddEmail,
} from '../src/addEmail/store';
import { BrandBackground } from '@dcl/ui-native';
import { setCoreForTests } from '../src/core';
import { createMockCore } from '../src/core/mock';

jest.mock('../src/platform/orientation', () => ({ setOrientation: jest.fn() }));
jest.mock('../src/discover/DiscoverScreen', () => ({
  DiscoverScreen: () => 'Discover behind',
}));
const { setOrientation } = jest.requireMock('../src/platform/orientation');

const trackScreen = jest.fn();
const trackClick = jest.fn();
const control = jest.fn();

type Script = {
  send?: (AddEmailError | null)[];
  verify?: (AddEmailError | null)[];
  claim?: ClaimResult[];
};

function scripted(script: Script = {}) {
  const calls: string[] = [];
  const api: AddEmailApi = {
    needsEmail: async () => true,
    sendCode: async email => {
      calls.push(`send:${email}`);
      return script.send?.shift() ?? null;
    },
    verify: async (email, code) => {
      calls.push(`verify:${email}:${code}`);
      return script.verify?.shift() ?? null;
    },
    claimReward: async campaign => {
      calls.push(`claim:${campaign}`);
      return script.claim?.shift() ?? 'granted';
    },
  };
  return { api, calls };
}

const text = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON());
const mounted: ReactTestRenderer[] = [];

function mount(
  api: AddEmailApi,
  preview?: AddEmailPreview,
  reward: string | null = 'MobilePet',
) {
  const onDone = jest.fn();
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <AddEmailSteps
        api={api}
        reward={reward}
        onDone={onDone}
        preview={preview}
      />,
    );
  });
  mounted.push(tree);
  return { tree, onDone };
}

/** A button by its label, or a link by its text. */
function press(tree: ReactTestRenderer, label: string) {
  const node = tree.root.find(
    n =>
      (n.props.accessibilityLabel === label || n.props.children === label) &&
      !!n.props.onPress,
  );
  return act(async () => {
    node.props.onPress();
  });
}

const input = (tree: ReactTestRenderer, label: string) =>
  tree.root.find(
    n => n.props.accessibilityLabel === label && !!n.props.onChangeText,
  );

function type(tree: ReactTestRenderer, label: string, value: string) {
  return act(async () => {
    input(tree, label).props.onChangeText(value);
  });
}

let windowSpy: jest.SpyInstance | undefined;

/** Resizes the window as a rotation does, notifying `useWindowDimensions`. */
function turn(width: number, height: number) {
  const window = { width, height, scale: 2, fontScale: 1 };
  windowSpy ??= jest.spyOn(Dimensions, 'get');
  windowSpy.mockReturnValue(window);
  act(() => Dimensions.set({ window, screen: window }));
}

const screens = () => trackScreen.mock.calls.map(([name]) => name);

beforeEach(() => {
  trackScreen.mockClear();
  trackClick.mockClear();
  setCoreForTests({
    ...createMockCore({ signedIn: true }),
    trackScreen,
    trackClick,
    control,
  });
  setOrientation.mockClear();
  control.mockClear();
});

afterEach(() => {
  // The resend countdown ticks until its dialog goes away.
  mounted.splice(0).forEach(tree => act(() => tree.unmount()));
  closeAddEmail();
  windowSpy?.mockRestore();
  windowSpy = undefined;
  setCoreForTests(undefined);
});

const emailDialog = (tree: ReactTestRenderer) =>
  tree.root.find(n => n.props.onShow && n.props.transparent);

describe('Add email', () => {
  it('adds the email and goes straight to claiming the Wearable', async () => {
    const { api, calls } = scripted();
    const { tree, onDone } = mount(api);
    expect(text(tree)).toContain('Add my email');
    await type(tree, 'Email', ' a@b.co ');
    await press(tree, 'ADD');
    expect(text(tree)).toContain('Enter verification code');
    expect(text(tree)).toContain('a@b.co');

    await type(tree, 'Enter verification code', '12 34-56');
    expect(calls).toEqual(['send:a@b.co', 'verify:a@b.co:123456']);
    expect(linkedEmail()).toBe('a@b.co');
    expect(text(tree)).toContain('Your email has been verified.');
    expect(text(tree)).not.toContain('GOT IT');

    await press(tree, 'CLAIM REWARD');
    expect(calls).toContain('claim:MobilePet');
    expect(text(tree)).toContain('Tap to continue');
    await press(tree, 'Tap to continue');
    expect(onDone).toHaveBeenCalled();

    expect(screens()).toEqual([
      'UPGRADE_OTP_START',
      'UPGRADE_OTP_SUBMIT',
      'UPGRADE_OTP_ENTERCODE',
      'UPGRADE_OTP_VERIFY',
      'ACCOUNT_UPGRADE_SUCCESS',
      'AUTH_SUCCESS',
      'ACCOUNT_UPGRADE_REWARD_SHOW',
    ]);
  });

  it('without a reward to grant, says the email was added and ends', async () => {
    const { api, calls } = scripted();
    const { tree, onDone } = mount(
      api,
      { step: 'code', email: 'a@b.co' },
      null,
    );
    await type(tree, 'Enter verification code', '123456');
    expect(text(tree)).toContain('Your email has been added to your account.');
    await press(tree, 'GOT IT');
    expect(onDone).toHaveBeenCalled();
    expect(calls).not.toContain('claim:MobilePet');
  });

  it('keeps ADD off until something is typed and refuses a malformed address', async () => {
    const { api, calls } = scripted();
    const { tree } = mount(api);
    const add = tree.root.find(
      n => n.props.accessibilityLabel === 'ADD' && !!n.props.onPress,
    );
    expect(add.props.accessibilityState.disabled).toBe(true);
    await type(tree, 'Email', 'name@email');
    await press(tree, 'ADD');
    expect(text(tree)).toContain('Invalid format.');
    expect(calls).toEqual([]);
    expect(screens()).toContain('UPGRADE_OTP_EMAIL_INVALID');
  });

  it('shows the server’s refusals on the email step', async () => {
    const { api } = scripted({ send: ['email_invalid', 'too_many_attempts'] });
    const { tree } = mount(api);
    await type(tree, 'Email', 'a@b.co');
    await press(tree, 'ADD');
    expect(text(tree)).toContain('Invalid format.');
    await press(tree, 'ADD');
    expect(text(tree)).toContain('Too many attempts.');
    expect(text(tree)).toContain('Add my email');
  });

  it('a failure to send says so and goes back to the typed email', async () => {
    const { api } = scripted({ send: ['email_send_failed'] });
    const { tree } = mount(api);
    await type(tree, 'Email', 'a@b.co');
    await press(tree, 'ADD');
    expect(text(tree)).toContain(
      'Something went wrong. Please try again later.',
    );
    await press(tree, 'OK');
    expect(text(tree)).toContain('Add my email');
    expect(input(tree, 'Email').props.value).toBe('a@b.co');
  });

  it('a wrong code stays on the code step, an outage asks to retry', async () => {
    const { api } = scripted({ verify: ['invalid_code', 'link_failed'] });
    const { tree } = mount(api, { step: 'code', email: 'a@b.co' });
    await type(tree, 'Enter verification code', '000000');
    expect(text(tree)).toContain(
      'The code is invalid or expired. Please resend code.',
    );
    await type(tree, 'Enter verification code', '111111');
    expect(text(tree)).toContain('Something went wrong. Please try again.');
    expect(text(tree)).toContain('Enter verification code');
    expect(screens()).toEqual([
      'UPGRADE_OTP_VERIFY',
      'UPGRADE_OTP_CODE_INVALID',
      'UPGRADE_OTP_VERIFY',
      'UPGRADE_OTP_CODE_INVALID',
    ]);
  });

  it('an email that has an account goes back to try another', async () => {
    const { api } = scripted({ verify: ['email_in_use'] });
    const { tree } = mount(api, { step: 'code', email: 'a@b.co' });
    await type(tree, 'Enter verification code', '123456');
    expect(text(tree)).toContain('Email already in use');
    expect(screens()).toContain('UPGRADE_OTP_EMAIL_BUSY');
    await press(tree, 'OK');
    expect(text(tree)).toContain('Add my email');
  });

  it('resends the code once the wait is over', async () => {
    const { api, calls } = scripted();
    const { tree } = mount(api, { step: 'code', email: 'a@b.co' });
    await press(tree, 'Resend Code');
    expect(calls).toEqual(['send:a@b.co']);
    expect(trackClick).toHaveBeenCalledWith(
      'RESEND_OTP',
      'UPGRADE_OTP_ENTERCODE',
      [],
    );
    expect(text(tree)).toMatch(/"0(2:00|1:59)"/);
  });

  it('sends one code per resend and checks one code at a time', async () => {
    let release!: () => void;
    const { api, calls } = scripted();
    const verify = api.verify;
    api.verify = (email, code) =>
      new Promise(resolve => {
        release = () => resolve(verify(email, code));
      });
    const { tree } = mount(api, { step: 'code', email: 'a@b.co' });
    const link = tree.root.find(
      n => n.props.children === 'Resend Code' && !!n.props.onPress,
    );
    await act(async () => {
      link.props.onPress();
      link.props.onPress();
    });
    expect(calls).toEqual(['send:a@b.co']);

    await type(tree, 'Enter verification code', '123456');
    await type(tree, 'Enter verification code', '123457');
    await act(async () => release());
    expect(calls).toEqual(['send:a@b.co', 'verify:a@b.co:123456']);
  });

  it('cancels from the email and the code steps', async () => {
    const email = mount(scripted().api);
    await press(email.tree, 'CANCEL');
    expect(email.onDone).toHaveBeenCalled();

    const code = mount(scripted().api, { step: 'code', email: 'a@b.co' });
    await press(code.tree, 'Close');
    expect(code.onDone).toHaveBeenCalled();
  });

  it('a reward that ran out says so and only closes', async () => {
    const { api, calls } = scripted({ claim: ['unavailable'] });
    const { tree, onDone } = mount(api, { step: 'claim' });
    await press(tree, 'CLAIM REWARD');
    expect(text(tree)).toContain('This reward is not available right now.');
    await press(tree, 'OK');
    expect(onDone).toHaveBeenCalled();
    expect(calls).toEqual(['claim:MobilePet']);
  });

  it('the App Review address is told where it signs in', async () => {
    const { api } = scripted({ send: ['review_account'] });
    const { tree } = mount(api);
    await type(tree, 'Email', 'a@b.co');
    await press(tree, 'ADD');
    expect(text(tree)).toContain('signs in from “Continue with email”');
  });

  it('a claim that fails can be retried; an owned item still ends claimed', async () => {
    const { api } = scripted({ claim: ['network', 'failed', 'alreadyOwned'] });
    const { tree } = mount(api, { step: 'claim' });
    await press(tree, 'CLAIM REWARD');
    expect(text(tree)).toContain('Check your connection');
    await press(tree, 'CLAIM REWARD');
    expect(text(tree)).toContain('Reward claim failed. Try again.');
    await press(tree, 'CLAIM REWARD');
    expect(text(tree)).toContain('You already have this reward.');
    expect(text(tree)).toContain('CLAIMED');
  });

  it('opens from a card and closes when it ends', async () => {
    const { api } = scripted();
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AddEmailFlow api={api} />);
    });
    mounted.push(tree);
    expect(tree.toJSON()).toBeNull();
    act(() => startAddEmail('settings'));
    expect(trackClick).toHaveBeenCalledWith(
      'UPGRADE_NOTICE_TAP',
      'UPGRADE_NOTICE_SHOW',
      [expect.objectContaining({ key: 'shown_in' })],
    );
    expect(text(tree)).toContain('Add my email');
    await press(tree, 'CANCEL');
    expect(tree.toJSON()).toBeNull();
  });

  it('from the in-world Settings, turns to portrait over the brand background and back', async () => {
    const { api } = scripted();
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AddEmailFlow api={api} />);
    });
    mounted.push(tree);
    turn(800, 360);
    act(() => startAddEmail('settings'));
    // No Discover over the live world: the flow turns the phone over the brand background.
    expect(text(tree)).not.toContain('Discover behind');
    expect(tree.root.findAllByType(BrandBackground)).toHaveLength(1);
    expect(setOrientation).toHaveBeenLastCalledWith('portrait');
    expect(control).toHaveBeenCalledTimes(1);

    turn(360, 800);
    await press(tree, 'CANCEL');
    // The card goes first; the turn back waits for its Modal to dismiss.
    expect(emailDialog(tree).props.visible).toBe(false);
    expect(setOrientation).toHaveBeenLastCalledWith('portrait');
    act(() => emailDialog(tree).props.onDismiss());
    expect(tree.toJSON()).toBeNull();
    expect(setOrientation).toHaveBeenLastCalledWith('landscape');
    expect(control).toHaveBeenCalledTimes(2);
  });

  it('over the world the flow still ends if the dialog never reports its dismissal', async () => {
    jest.useFakeTimers();
    try {
      const { api } = scripted();
      let tree!: ReactTestRenderer;
      act(() => {
        tree = create(<AddEmailFlow api={api} />);
      });
      mounted.push(tree);
      turn(800, 360);
      act(() => startAddEmail('settings'));
      turn(360, 800);
      await press(tree, 'CANCEL');
      expect(tree.toJSON()).not.toBeNull();
      act(() => {
        jest.advanceTimersByTime(1000);
      });
      expect(tree.toJSON()).toBeNull();
      expect(setOrientation).toHaveBeenLastCalledWith('landscape');
    } finally {
      jest.useRealTimers();
    }
  });

  it('on Android over the world, closing does not wait for a dismissal', async () => {
    Platform.OS = 'android';
    try {
      const { api } = scripted();
      let tree!: ReactTestRenderer;
      act(() => {
        tree = create(<AddEmailFlow api={api} />);
      });
      mounted.push(tree);
      turn(800, 360);
      act(() => startAddEmail('settings'));
      turn(360, 800);
      await press(tree, 'CANCEL');
      expect(tree.toJSON()).toBeNull();
      expect(setOrientation).toHaveBeenLastCalledWith('landscape');
    } finally {
      Platform.OS = 'ios';
    }
  });

  it('over the world, the email dialog (and its keyboard) waits for portrait', () => {
    const { api } = scripted();
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AddEmailFlow api={api} />);
    });
    mounted.push(tree);
    turn(800, 360);
    act(() => startAddEmail('settings'));
    expect(text(tree)).not.toContain('Add my email');
    expect(emailDialog(tree).props.visible).toBe(false);
    turn(360, 800);
    expect(text(tree)).toContain('Add my email');
    expect(emailDialog(tree).props.visible).toBe(true);
  });

  it('a sign-out while it is open leaves it closed for the next account', async () => {
    const { api } = scripted();
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AddEmailFlow api={api} />);
    });
    act(() => startAddEmail('discover_pregame'));
    act(() => tree.unmount());
    act(() => {
      tree = create(<AddEmailFlow api={api} />);
    });
    mounted.push(tree);
    expect(tree.toJSON()).toBeNull();
  });

  it('over the world, a flow cut short (sign-out) still gives the landscape world back', () => {
    const { api } = scripted();
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AddEmailFlow api={api} />);
    });
    turn(800, 360);
    act(() => startAddEmail('settings'));
    expect(setOrientation).toHaveBeenLastCalledWith('portrait');
    act(() => tree.unmount());
    expect(setOrientation).toHaveBeenLastCalledWith('landscape');
    expect(control).toHaveBeenCalledTimes(2);
    turn(360, 800);
  });

  it('from a portrait screen, keeps the screen as it is', async () => {
    const { api } = scripted();
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<AddEmailFlow api={api} />);
    });
    mounted.push(tree);
    act(() => startAddEmail('discover_pregame'));
    expect(text(tree)).not.toContain('Discover behind');
    expect(setOrientation).not.toHaveBeenCalled();
  });
});

describe('email field keyboard', () => {
  const focus = jest.fn();
  const blur = jest.fn();
  const visible = jest.spyOn(Keyboard, 'isVisible');
  const show = (os: 'ios' | 'android') => {
    Platform.OS = os;
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <AddEmailSteps api={scripted().api} reward={null} onDone={jest.fn()} />,
      );
    });
    mounted.push(tree);
    const field = tree.root.findByType(TextInput).instance;
    field.focus = focus;
    field.blur = blur;
    const modal = tree.root.find(
      n => typeof n.props.onShow === 'function' && n.props.transparent,
    );
    act(() => modal.props.onShow());
  };
  const wait = (ms: number) =>
    act(() => {
      jest.advanceTimersByTime(ms);
    });
  beforeEach(() => {
    jest.useFakeTimers();
    visible.mockReturnValue(false);
  });
  afterEach(() => {
    jest.useRealTimers();
    focus.mockClear();
    blur.mockClear();
    Platform.OS = 'ios';
  });

  it('on Android focuses the field once the dialog shows and releases it before each retry', () => {
    show('android');
    wait(0);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(blur).not.toHaveBeenCalled();
    wait(300);
    expect(blur).toHaveBeenCalledTimes(1);
    wait(80);
    expect(focus).toHaveBeenCalledTimes(2);
    visible.mockReturnValue(true);
    wait(2000);
    expect(focus).toHaveBeenCalledTimes(2);
    expect(blur).toHaveBeenCalledTimes(1);
  });

  it('on Android gives up after a few tries', () => {
    show('android');
    wait(5000);
    expect(focus).toHaveBeenCalledTimes(4);
  });

  it.each(['ios', 'android'] as const)(
    'on %s the field does not autofocus before the dialog shows',
    os => {
      Platform.OS = os;
      let tree!: ReactTestRenderer;
      act(() => {
        tree = create(
          <AddEmailSteps
            api={scripted().api}
            reward={null}
            onDone={jest.fn()}
          />,
        );
      });
      mounted.push(tree);
      expect(tree.root.findByType(TextInput).props.autoFocus).toBe(false);
    },
  );

  it('on iOS focuses the field once, without retries, when the dialog shows', () => {
    show('ios');
    wait(0);
    expect(focus).toHaveBeenCalledTimes(1);
    wait(2000);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(blur).not.toHaveBeenCalled();
  });
});
