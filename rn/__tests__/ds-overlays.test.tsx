import { ReactElement } from 'react';
import { act, create, ReactTestInstance } from 'react-test-renderer';
import {
  AccessibilityInfo,
  Animated,
  Dimensions,
  Pressable,
  StyleSheet,
} from 'react-native';
import {
  BottomSheet,
  ClaimDialog,
  ClaimState,
  CreditsPurchaseDialog,
  Dialog,
  OtpDialog,
  OtpState,
  ToastProvider,
  nearestSnap,
  SWIPE_DP,
  swipedSnap,
  snapHeights,
  toastReducer,
  useToast,
} from '@dcl/ui-native';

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

describe('Dialog placement', () => {
  it('caps the room above a short card at 35% of the screen', () => {
    const tree = render(
      <Dialog visible title="T" buttons={[]} onRequestClose={() => {}} />,
    );
    const spaces = tree.root.findAll(
      n =>
        typeof n.type === 'string' &&
        n.props.pointerEvents === 'none' &&
        StyleSheet.flatten(n.props.style)?.flex === 1,
    );
    const { height } = Dimensions.get('window');
    expect(StyleSheet.flatten(spaces[0].props.style).maxHeight).toBeCloseTo(
      height * 0.35,
    );
    expect(StyleSheet.flatten(spaces[1].props.style).maxHeight).toBeUndefined();
  });
});

describe('Dialog placement in landscape', () => {
  it('centres a short card instead of capping the room above it', () => {
    const spy = jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 800, height: 360, scale: 2, fontScale: 1 });
    try {
      const tree = render(
        <Dialog visible title="T" buttons={[]} onRequestClose={() => {}} />,
      );
      const spaces = tree.root.findAll(
        n =>
          typeof n.type === 'string' &&
          n.props.pointerEvents === 'none' &&
          StyleSheet.flatten(n.props.style)?.flex === 1,
      );
      expect(spaces).toHaveLength(2);
      spaces.forEach(space =>
        expect(StyleSheet.flatten(space.props.style).maxHeight).toBeUndefined(),
      );
    } finally {
      spy.mockRestore();
    }
  });
});

describe('ClaimDialog', () => {
  const claim = (state: ClaimState, onClaim = jest.fn(), onClose = jest.fn()) =>
    render(
      <ClaimDialog
        visible
        state={state}
        title="You’re all set"
        body="Enjoy the free wearable!"
        reward={{ uri: 'mock:reward' }}
        buttonLabel="Claim reward"
        continueLabel="Tap to continue"
        onClaim={onClaim}
        onRequestClose={onClose}
      />,
    );

  it('claims from the default state', () => {
    const onClaim = jest.fn();
    const tree = claim('default', onClaim);
    expect(text(tree)).not.toContain('Tap to continue');
    act(() => pressable(tree, 'Claim reward').props.onPress());
    expect(onClaim).toHaveBeenCalled();
  });

  it('locks the button while loading and shows the spinner', () => {
    const tree = claim('loading');
    expect(text(tree)).toContain('"disabled":true');
    expect(text(tree)).toContain('progressbar');
  });

  it('closes on a tap once claimed', () => {
    const onClose = jest.fn();
    const tree = claim('claimed', jest.fn(), onClose);
    expect(text(tree)).toContain('Tap to continue');
    act(() => pressable(tree, 'Tap to continue').props.onPress());
    expect(onClose).toHaveBeenCalled();
  });
});

describe('CreditsPurchaseDialog', () => {
  it('shows the amount and closes on a tap', () => {
    const onClose = jest.fn();
    const tree = render(
      <CreditsPurchaseDialog
        visible
        title="Purchase Successful"
        amount="Credits x10"
        continueLabel="Tap to continue"
        onRequestClose={onClose}
      />,
    );
    expect(text(tree)).toContain('Credits x10');
    act(() => pressable(tree, 'Tap to continue').props.onPress());
    expect(onClose).toHaveBeenCalled();
  });

  it('leaves the caption out when there is no continue label', () => {
    const tree = render(
      <CreditsPurchaseDialog
        visible
        title="Purchase Successful"
        amount="Credits x10"
        onRequestClose={jest.fn()}
      />,
    );
    expect(text(tree)).not.toContain('Tap to continue');
  });
});

describe('OtpDialog', () => {
  const otp = (
    state: OtpState,
    onResend = jest.fn(),
    onClose = jest.fn(),
    resendDisabled = false,
  ) =>
    render(
      <OtpDialog
        visible
        state={state}
        title="Enter verification code"
        body="One time password sent to you."
        code="12"
        onChangeCode={jest.fn()}
        codeLabel="Verification code"
        errorMessage="The code is invalid"
        verifyingLabel="Verifying..."
        resendPrompt="Didn’t get an email?"
        resendLabel={resendDisabled ? '00:30' : 'Resend Code'}
        resendDisabled={resendDisabled}
        onResend={onResend}
        onRequestClose={onClose}
      />,
    );

  it('shows the error message only in the error state', () => {
    expect(text(otp('default'))).not.toContain('The code is invalid');
    expect(text(otp('error'))).toContain('The code is invalid');
  });

  it('shows the spinner row while verifying', () => {
    expect(text(otp('default'))).not.toContain('Verifying...');
    const tree = otp('verifying');
    expect(text(tree)).toContain('Verifying...');
    expect(text(tree)).toContain('progressbar');
  });

  it('resends and closes', () => {
    const onResend = jest.fn();
    const onClose = jest.fn();
    const tree = otp('default', onResend, onClose);
    act(() =>
      tree.root
        .findAll(
          n => n.props.accessibilityRole === 'link' && n.props.onPress,
        )[0]
        .props.onPress(),
    );
    expect(onResend).toHaveBeenCalled();
    act(() => pressable(tree, 'Close').props.onPress());
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the countdown as a disabled link', () => {
    const tree = otp('default', jest.fn(), jest.fn(), true);
    const link = tree.root.findAll(
      n => n.props.accessibilityRole === 'link' && n.props.onPress,
    )[0];
    expect(link.props.disabled).toBe(true);
    expect(text(tree)).toContain('00:30');
  });
});

describe('Dialog', () => {
  it('renders title, body and fires button callbacks', () => {
    const onLeave = jest.fn();
    const onStay = jest.fn();
    const tree = render(
      <Dialog
        visible
        icon="alert"
        title="Leave without saving?"
        body="You will lose changes."
        buttons={[
          { label: 'LEAVE', tone: 'secondary', onPress: onLeave },
          { label: 'STAY', onPress: onStay },
        ]}
        onRequestClose={() => {}}
      />,
    );
    const out = text(tree);
    expect(out).toContain('Leave without saving?');
    expect(out).toContain('You will lose changes.');
    act(() => pressable(tree, 'STAY').props.onPress());
    act(() => pressable(tree, 'LEAVE').props.onPress());
    expect(onStay).toHaveBeenCalled();
    expect(onLeave).toHaveBeenCalled();
  });

  it('renders nothing visible when hidden', () => {
    const tree = render(
      <Dialog
        visible={false}
        title="Hidden"
        buttons={[]}
        onRequestClose={() => {}}
      />,
    );
    expect(text(tree) ?? '').not.toContain('Hidden');
  });

  it('renders custom children', () => {
    const tree = render(
      <Dialog visible title="Add Link" buttons={[]} onRequestClose={() => {}}>
        <Pressable accessibilityLabel="inner" />
      </Dialog>,
    );
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'inner' }).length,
    ).toBeGreaterThan(0);
  });
});

describe('toastReducer', () => {
  it('adds and removes toasts', () => {
    const a = toastReducer([], {
      type: 'show',
      toast: { id: 1, message: 'hi' },
    });
    expect(a).toHaveLength(1);
    expect(toastReducer(a, { type: 'hide', id: 1 })).toEqual([]);
    expect(toastReducer(a, { type: 'hide', id: 9 })).toBe(a);
  });

  it('keeps only the latest toast', () => {
    const a = toastReducer([], {
      type: 'show',
      toast: { id: 1, message: 'a' },
    });
    const b = toastReducer(a, { type: 'show', toast: { id: 2, message: 'b' } });
    expect(b.map(t => t.id)).toEqual([2]);
  });
});

describe('Toast host', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function Trigger() {
    const show = useToast();
    return (
      <Pressable
        accessibilityLabel="go"
        onPress={() => show('Copied', { duration: 1000 })}
      />
    );
  }

  it('shows then dismisses a toast', () => {
    const tree = render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    expect(text(tree)).not.toContain('Copied');
    act(() => pressable(tree, 'go').props.onPress());
    expect(text(tree)).toContain('Copied');
    act(() => {
      jest.advanceTimersByTime(1500);
    });
    expect(text(tree)).not.toContain('Copied');
    act(() => tree.unmount());
  });
});

describe('snap math', () => {
  const heights = snapHeights(1000, { peek: 100, half: 0.5, full: 1 });

  it('computes visible heights per snap', () => {
    expect(heights).toEqual({ peek: 100, half: 500, full: 1000 });
  });

  it('picks the nearest snap for a slow release', () => {
    expect(nearestSnap(120, 0, heights)).toBe('peek');
    expect(nearestSnap(320, 0, heights)).toBe('half');
    expect(nearestSnap(800, 0, heights)).toBe('full');
  });

  it('lets a fast fling carry to the next snap', () => {
    expect(nearestSnap(500, -2, heights)).toBe('full');
    expect(nearestSnap(500, 2, heights)).toBe('peek');
  });
});

describe('swipedSnap', () => {
  it('steps one snap on a swipe of SWIPE_DP or more, and none on a shorter one', () => {
    expect(swipedSnap('half', -SWIPE_DP)).toBe('full');
    expect(swipedSnap('half', SWIPE_DP)).toBe('peek');
    expect(swipedSnap('full', 900)).toBe('half');
    expect(swipedSnap('full', -900)).toBe('full');
    expect(swipedSnap('peek', 900)).toBe('peek');
    expect(swipedSnap('half', SWIPE_DP - 1)).toBe('half');
    expect(swipedSnap('half', 1 - SWIPE_DP)).toBe('half');
  });
});

describe('BottomSheet', () => {
  it('settles on a spring that rests on the target, not in its sub-pixel tail', () => {
    jest.useFakeTimers();
    const spring = jest.spyOn(Animated, 'spring');
    try {
      const sheet = (snap: 'half' | 'full') => (
        <BottomSheet snap={snap} containerHeight={800} onSnapChange={() => {}}>
          <Pressable />
        </BottomSheet>
      );
      const tree = render(sheet('half'));
      act(() => tree.update(sheet('full')));
      expect(spring).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          restDisplacementThreshold: 1,
          restSpeedThreshold: 1,
        }),
      );
    } finally {
      spring.mockRestore();
      jest.useRealTimers();
    }
  });

  it('renders children and the handle toggles the snap', () => {
    const onSnapChange = jest.fn();
    const tree = render(
      <BottomSheet
        snap="half"
        containerHeight={800}
        onSnapChange={onSnapChange}
      >
        <Pressable accessibilityLabel="content" />
      </BottomSheet>,
    );
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'content' }).length,
    ).toBeGreaterThan(0);
    act(() => pressable(tree, 'Expand sheet').props.onPress());
    expect(onSnapChange).toHaveBeenCalledWith('full');
  });

  it('collapses from full to half', () => {
    const onSnapChange = jest.fn();
    const tree = render(
      <BottomSheet
        snap="full"
        containerHeight={800}
        onSnapChange={onSnapChange}
      >
        <Pressable />
      </BottomSheet>,
    );
    act(() => pressable(tree, 'Collapse sheet').props.onPress());
    expect(onSnapChange).toHaveBeenCalledWith('half');
  });

  // translateY of the sheet and of its footer (half 480, full 800).
  const shifts = (tree: ReturnType<typeof create>) => {
    const moved = tree.root.findAll(
      n =>
        typeof n.type === 'string' &&
        StyleSheet.flatten(n.props.style)?.transform !== undefined,
    );
    const y = (n: ReactTestInstance) =>
      StyleSheet.flatten(n.props.style).transform[0].translateY;
    const holding = moved.filter(
      n => n.findAll(c => c.props.accessibilityLabel === 'footer').length,
    );
    return { sheet: y(moved[0]), footer: y(holding[holding.length - 1]) };
  };
  const withFooter = (snap: 'half' | 'full', enter = false) => (
    <BottomSheet
      snap={snap}
      containerHeight={800}
      enter={enter}
      onSnapChange={() => {}}
      footer={<Pressable accessibilityLabel="footer" />}
    >
      <Pressable />
    </BottomSheet>
  );

  it('keeps the footer at the container bottom from half up', () => {
    expect(shifts(render(withFooter('half')))).toEqual({
      sheet: 320,
      footer: -320,
    });
    expect(shifts(render(withFooter('full')))).toEqual({
      sheet: 0,
      footer: 0,
    });
  });

  // Frames pass before the Reduce Motion answer: the sheet must not start moving in them.
  const enterWith = async (reduced: boolean) => {
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValueOnce(reduced);
    const tree = render(withFooter('half', true));
    act(() => jest.advanceTimersByTime(48));
    const held = shifts(tree);
    await act(async () => {});
    const answered = shifts(tree);
    act(() => jest.advanceTimersByTime(3000));
    return { held, answered, settled: shifts(tree) };
  };

  it('slides up from below on enter, the footer riding with it', async () => {
    jest.useFakeTimers();
    try {
      const { held, answered, settled } = await enterWith(false);
      expect(held).toEqual({ sheet: 800, footer: -320 });
      expect(answered.sheet).toBe(800);
      expect(settled).toEqual({ sheet: 320, footer: -320 });
    } finally {
      jest.useRealTimers();
    }
  });

  it('with Reduce Motion on, appears in place without sliding first', async () => {
    jest.useFakeTimers();
    try {
      const { held, answered, settled } = await enterWith(true);
      expect(held.sheet).toBe(800);
      expect(answered.sheet).toBe(320);
      expect(settled.sheet).toBe(320);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reports the end of a move that a new container size cuts short', () => {
    jest.useFakeTimers();
    try {
      const onMovingChange = jest.fn();
      const sheet = (snap: 'half' | 'full', height: number) => (
        <BottomSheet
          snap={snap}
          containerHeight={height}
          onSnapChange={() => {}}
          onMovingChange={onMovingChange}
        >
          <Pressable />
        </BottomSheet>
      );
      const tree = render(sheet('half', 800));
      act(() => tree.update(sheet('full', 800)));
      expect(onMovingChange).toHaveBeenLastCalledWith(true);
      act(() => tree.update(sheet('full', 400)));
      expect(onMovingChange).toHaveBeenLastCalledWith(false);
    } finally {
      jest.useRealTimers();
    }
  });
});
