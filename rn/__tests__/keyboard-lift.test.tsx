import { Dimensions, Keyboard, Platform } from 'react-native';
import { act, create } from 'react-test-renderer';
import { useKeyboardLift } from '../packages/ui-native/src/Dialog';

type Listener = (e: unknown) => void;
const listeners: Record<string, Listener> = {};
const subscribed: string[] = [];

let lift = -1;
let expecting = false;
function Probe() {
  lift = useKeyboardLift(true, expecting);
  return null;
}

const emit = (name: string, screenY: number, height: number) =>
  act(() => listeners[name]?.({ endCoordinates: { screenY, height } }));

function mount(
  os: 'ios' | 'android',
  visible: object | null = null,
  width = 360,
) {
  Platform.OS = os;
  jest.spyOn(Dimensions, 'get').mockReturnValue({
    width,
    height: 800,
    scale: 2,
    fontScale: 1,
  });
  if (typeof Keyboard.metrics === 'function') {
    jest.spyOn(Keyboard, 'metrics').mockReturnValue(visible as never);
  }
  Object.keys(listeners).forEach(k => delete listeners[k]);
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((
    name: string,
    cb: Listener,
  ) => {
    subscribed.push(name);
    listeners[name] = cb;
    return { remove: jest.fn() };
  }) as never);
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(<Probe />);
  });
  return tree;
}

afterEach(() => {
  expecting = false;
  jest.restoreAllMocks();
  subscribed.length = 0;
  Platform.OS = 'ios';
});

describe('useKeyboardLift', () => {
  it('on iOS follows the keyboard frame, measured from its top', () => {
    mount('ios');
    emit('keyboardDidShow', 500, 300);
    expect(lift).toBe(300);
    emit('keyboardDidChangeFrame', 560, 240);
    expect(lift).toBe(240);
    emit('keyboardDidChangeFrame', 900, 0);
    expect(lift).toBe(0);
  });

  it('on Android keeps the reported height and ignores frame changes', () => {
    mount('android');
    expect(subscribed).not.toContain('keyboardDidChangeFrame');
    emit('keyboardDidShow', 500, 300);
    expect(lift).toBe(300);
    emit('keyboardDidChangeFrame', 560, 240);
    expect(lift).toBe(300);
  });

  it('on iOS reads a keyboard that is already up when it activates', () => {
    mount('ios', { screenY: 520, height: 280 });
    expect(lift).toBe(280);
  });

  it('on iOS follows keyboardWillShow, the final frame at the start of the animation', () => {
    mount('ios');
    emit('keyboardWillShow', 500, 300);
    expect(lift).toBe(300);
  });

  it('on iOS measures against the window height at event time', () => {
    mount('ios');
    jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 800,
      height: 360,
      scale: 2,
      fontScale: 1,
    });
    emit('keyboardDidShow', 200, 160);
    expect(lift).toBe(160);
  });

  it('on Android ignores a keyboard read from metrics only for its height', () => {
    mount('android', { screenY: 520, height: 280 });
    expect(lift).toBe(280);
    expect(subscribed).not.toContain('keyboardWillShow');
  });

  it('starts a card that expects the keyboard at the last lift for this window width', () => {
    const first = mount('android', null, 411);
    emit('keyboardDidShow', 500, 300);
    expect(lift).toBe(300);
    first.unmount();

    expecting = true;
    mount('android', null, 411);
    expect(lift).toBe(300);
  });

  it('does not seed a card that does not expect the keyboard, or another window width', () => {
    const first = mount('android', null, 411);
    emit('keyboardDidShow', 500, 300);
    first.unmount();

    mount('android', null, 411);
    expect(lift).toBe(0);

    expecting = true;
    mount('android', null, 780);
    expect(lift).toBe(0);
  });

  it('does not fail where Keyboard has no metrics (react-native-web)', () => {
    const real = Keyboard.metrics;
    (Keyboard as { metrics?: unknown }).metrics = undefined;
    try {
      expect(() => mount('ios')).not.toThrow();
      emit('keyboardDidShow', 500, 300);
      expect(lift).toBe(300);
    } finally {
      Keyboard.metrics = real;
    }
  });
});
