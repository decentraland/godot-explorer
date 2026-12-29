import { ReactElement } from 'react';
import {
  AccessibilityInfo,
  Animated,
  StyleSheet,
  Text,
  TextInput,
} from 'react-native';
import { act, create, ReactTestInstance } from 'react-test-renderer';
import {
  AppText,
  Button,
  Checkbox,
  controlHeight,
  Dropdown,
  Header,
  IconButton,
  LoginButton,
  SearchField,
  Slider,
  Switch,
  TextField,
  alpha,
  counterLabel,
  sliderValueFromX,
  u,
} from '@dcl/ui-native';

function render(element: ReactElement) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(element);
  });
  return tree;
}

const noop = () => {};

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

describe('Switch', () => {
  it('reports its state and toggles', () => {
    const onChange = jest.fn();
    const tree = render(<Switch value label="Dynamic" onChange={onChange} />);
    const node = pressable(tree, 'Dynamic');
    expect(node.props.accessibilityRole).toBe('switch');
    expect(node.props.accessibilityState).toMatchObject({ checked: true });
    act(() => node.props.onPress());
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('ignores presses when disabled', () => {
    const onChange = jest.fn();
    const tree = render(
      <Switch value={false} label="A" disabled onChange={onChange} />,
    );
    const node = pressable(tree, 'A');
    expect(node.props.accessibilityState).toMatchObject({ disabled: true });
    expect(node.props.disabled).toBe(true);
  });
});

describe('Checkbox', () => {
  it('toggles from the whole row and reports its state', () => {
    const onChange = jest.fn();
    const tree = render(
      <Checkbox checked={false} label="Accept" onChange={onChange} />,
    );
    const node = pressable(tree, 'Accept');
    expect(node.props.accessibilityRole).toBe('checkbox');
    expect(node.props.accessibilityState).toMatchObject({ checked: false });
    act(() => node.props.onPress());
    expect(onChange).toHaveBeenCalledWith(true);
    expect(text(tree)).toContain('Accept');
  });

  it('is inert when disabled', () => {
    const tree = render(
      <Checkbox checked disabled label="Locked" onChange={() => {}} />,
    );
    expect(pressable(tree, 'Locked').props.disabled).toBe(true);
  });
});

describe('Header', () => {
  it('shows title, back, search and credits', () => {
    const onBack = jest.fn();
    const onSearch = jest.fn();
    const tree = render(
      <Header
        title="Backpack"
        onBack={onBack}
        onSearch={onSearch}
        credits={{ amount: 42 }}
      />,
    );
    const out = text(tree);
    expect(out).toContain('Backpack');
    expect(out).toContain('42');
    act(() => pressable(tree, 'Back').props.onPress());
    act(() => pressable(tree, 'Search').props.onPress());
    expect(onBack).toHaveBeenCalled();
    expect(onSearch).toHaveBeenCalled();
  });

  it('forces the landscape TitleButton with a Small, disabled action', () => {
    const action = {
      label: 'READ ALL',
      onPress: () => {},
      disabled: true,
      small: true,
    };
    // Jest's window is portrait: without `landscape` there is no action at all.
    expect(
      text(render(<Header title="Notifications" action={action} />)),
    ).not.toContain('READ ALL');
    const tree = render(
      <Header landscape title="Notifications" action={action} />,
    );
    const title = tree.root
      .findAllByType(Text)
      .find(node => node.props.children === 'Notifications')!;
    expect(StyleSheet.flatten(title.props.style)).toEqual(
      expect.objectContaining({ fontSize: u(22), lineHeight: u(22) * 1.21 }),
    );
    const button = pressable(tree, 'READ ALL');
    expect(button.props.accessibilityState.disabled).toBe(true);
    expect(StyleSheet.flatten(button.props.style({ pressed: false }))).toEqual(
      expect.objectContaining({ minHeight: controlHeight.sm }),
    );
  });

  it('replaces the title with the search field when open', () => {
    const onClose = jest.fn();
    const tree = render(
      <Header
        title="Backpack"
        search={{ value: 'hat', onChangeText: () => {}, onClose }}
      />,
    );
    expect(tree.root.findAllByProps({ value: 'hat' }).length).toBeGreaterThan(
      0,
    );
    act(() => pressable(tree, 'Back').props.onPress());
    expect(onClose).toHaveBeenCalled();
  });
});

describe('sliderValueFromX', () => {
  it('maps position to a stepped value and clamps', () => {
    expect(sliderValueFromX(50, 100)).toBe(50);
    expect(sliderValueFromX(-20, 100)).toBe(0);
    expect(sliderValueFromX(250, 100)).toBe(100);
    expect(sliderValueFromX(33, 100, 0, 100, 10)).toBe(30);
    expect(sliderValueFromX(10, 0)).toBe(0);
  });
});

describe('Slider', () => {
  it('shows label and percentage', () => {
    const tree = render(
      <Slider label="General" value={42} onChange={() => {}} />,
    );
    expect(text(tree)).toContain('General');
    expect(text(tree)).toContain('42%');
  });

  it('exposes adjustable accessibility and steps via actions', () => {
    const onChange = jest.fn();
    const tree = render(
      <Slider label="General" value={42} onChange={onChange} />,
    );
    const node = tree.root.findAllByProps({
      accessibilityRole: 'adjustable',
    })[0];
    expect(node.props.accessibilityValue).toMatchObject({
      min: 0,
      max: 100,
      now: 42,
    });
    act(() =>
      node.props.onAccessibilityAction({
        nativeEvent: { actionName: 'increment' },
      }),
    );
    expect(onChange).toHaveBeenCalledWith(43);
  });
});

describe('Dropdown', () => {
  const options = [
    { value: 'en', label: 'English' },
    { value: 'es', label: 'Espanol' },
  ];

  it('shows the selected label or the placeholder', () => {
    const a = render(
      <Dropdown
        label="Lang"
        value="es"
        options={options}
        onChange={() => {}}
      />,
    );
    expect(text(a)).toContain('Espanol');
    const b = render(
      <Dropdown
        label="Lang"
        value={null}
        placeholder="Select"
        options={options}
        onChange={() => {}}
      />,
    );
    expect(text(b)).toContain('Select');
  });

  it('opens, selects and closes', () => {
    const onChange = jest.fn();
    const tree = render(
      <Dropdown
        label="Lang"
        value="en"
        options={options}
        onChange={onChange}
      />,
    );
    expect(text(tree)).not.toContain('Espanol');
    act(() => pressable(tree, 'Lang').props.onPress());
    expect(text(tree)).toContain('Espanol');
    act(() => pressable(tree, 'Espanol').props.onPress());
    expect(onChange).toHaveBeenCalledWith('es');
    expect(text(tree)).not.toContain('Espanol');
  });

  it('does not open when disabled', () => {
    const tree = render(
      <Dropdown
        label="Lang"
        value="en"
        disabled
        helper="Hint"
        options={options}
        onChange={() => {}}
      />,
    );
    act(() => pressable(tree, 'Lang').props.onPress());
    expect(text(tree)).not.toContain('Espanol');
    const hint = tree.root
      .findAllByType(AppText)
      .find(n => n.props.children === 'Hint');
    expect(StyleSheet.flatten(hint?.props.style).color).toBe(alpha['gray-30']);
  });

  it('cannot open when read-only and shows an error message', () => {
    const tree = render(
      <Dropdown
        label="Lang"
        value="en"
        readOnly
        error="Required"
        options={options}
        onChange={() => {}}
      />,
    );
    const field = tree.root.findByProps({ accessibilityLabel: 'Lang' });
    expect(field.props.accessibilityRole).toBe('text');
    expect(field.props.onPress).toBeUndefined();
    expect(text(tree)).not.toContain('Espanol');
    expect(text(tree)).toContain('Required');
  });

  it('can open upwards', () => {
    const tree = render(
      <Dropdown
        label="Lang"
        value="en"
        direction="up"
        defaultOpen
        options={options}
        onChange={() => {}}
      />,
    );
    expect(text(tree)).toContain('Espanol');
  });
});

describe('counterLabel', () => {
  it('formats length over max', () => {
    expect(counterLabel(3, 15)).toBe('3/15');
  });
});

describe('TextField', () => {
  it('renders label, helper counter and error', () => {
    const tree = render(
      <TextField
        label="Title"
        value="abc"
        maxLength={15}
        showCounter
        error="Too short"
        onChangeText={() => {}}
      />,
    );
    const out = text(tree);
    expect(out).toContain('Title');
    expect(out).toContain('3/15');
    expect(out).toContain('Too short');
  });

  it('forwards text and disables editing', () => {
    const onChangeText = jest.fn();
    const tree = render(
      <TextField label="T" value="" disabled onChangeText={onChangeText} />,
    );
    const input = tree.root.findByProps({
      accessibilityLabel: 'T',
      editable: false,
    });
    expect(input).toBeTruthy();
  });

  it('shows a clear button while focused and calls onClear', () => {
    const onClear = jest.fn();
    const onChangeText = jest.fn();
    const tree = render(
      <TextField
        label="T"
        value="abc"
        onChangeText={onChangeText}
        onClear={onClear}
      />,
    );
    const input = tree.root
      .findAllByProps({ accessibilityLabel: 'T' })
      .find(n => n.props.onFocus)!;
    act(() => input.props.onFocus());
    act(() => pressable(tree, 'Clear').props.onPress());
    expect(onClear).toHaveBeenCalled();
  });

  it('makes the entire single-line field a keyboard scroll target', () => {
    const tree = render(
      <TextField label="URL" value="" onChangeText={() => {}} />,
    );
    const input = tree.root.findByType(TextInput);
    expect(StyleSheet.flatten(input.props.style).alignSelf).toBe('stretch');
  });

  it('supports multiline', () => {
    const tree = render(
      <TextField label="T" value="" multiline onChangeText={() => {}} />,
    );
    expect(
      tree.root.findAllByProps({ multiline: true }).length,
    ).toBeGreaterThan(0);
  });
});

describe('SearchField', () => {
  it('submits, clears and goes back', () => {
    const onSubmit = jest.fn();
    const onChangeText = jest.fn();
    const onBack = jest.fn();
    const tree = render(
      <SearchField
        value="casa"
        placeholder="Search"
        onChangeText={onChangeText}
        onSubmit={onSubmit}
        onBack={onBack}
      />,
    );
    const input = tree.root
      .findAllByProps({ placeholder: 'Search' })
      .find(n => n.props.onSubmitEditing)!;
    act(() => input.props.onSubmitEditing());
    expect(onSubmit).toHaveBeenCalledWith('casa');
    act(() => pressable(tree, 'Clear search').props.onPress());
    expect(onChangeText).toHaveBeenCalledWith('');
    act(() => pressable(tree, 'Back').props.onPress());
    expect(onBack).toHaveBeenCalled();
  });

  it('takes the query as typed: no autocorrect, capitals or suggestions', () => {
    const tree = render(<SearchField value="" onChangeText={() => {}} />);
    const input = tree.root
      .findAll(node => typeof node.props.onSubmitEditing === 'function')
      .at(-1)!;
    expect(input.props).toMatchObject({
      autoCorrect: false,
      autoCapitalize: 'none',
      spellCheck: false,
      autoComplete: 'off',
    });
  });

  it('renders the framed variant', () => {
    const tree = render(
      <SearchField framed value="x" onChangeText={() => {}} />,
    );
    const flat = JSON.stringify(tree.toJSON());
    expect(flat).toContain('"borderColor":"#E8B9FF"');
  });

  it('hides clear when empty', () => {
    const tree = render(<SearchField value="" onChangeText={() => {}} />);
    expect(
      tree.root.findAllByProps({ accessibilityLabel: 'Clear search' }),
    ).toHaveLength(0);
  });
});

describe('Button', () => {
  it('presses and respects disabled', () => {
    const onPress = jest.fn();
    const tree = render(
      <Button tone="secondary" label="SIGN OUT" onPress={onPress} />,
    );
    act(() => pressable(tree, 'SIGN OUT').props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    const off = render(
      <Button tone="secondary" label="CLEAN" disabled onPress={onPress} />,
    );
    expect(pressable(off, 'CLEAN').props.disabled).toBe(true);
  });

  it('exposes the reminder toggle state', () => {
    const set = render(
      <Button
        tone="reminder"
        selected
        icon="check"
        label="REMIND ME"
        onPress={() => {}}
      />,
    );
    expect(pressable(set, 'REMIND ME').props.accessibilityState).toEqual({
      disabled: false,
      selected: true,
    });
    const plain = render(
      <Button tone="secondary" label="PLAIN" onPress={() => {}} />,
    );
    expect(pressable(plain, 'PLAIN').props.accessibilityState).toEqual({
      disabled: false,
    });
  });
});

describe('Loading state', () => {
  const dots = (tree: ReturnType<typeof create>) =>
    tree.root
      .findAll(n => typeof n.type === 'string' && n.props.children === '.')
      .map(dot => {
        // The Animated.View's own opacity: the host view only has the value it last rendered.
        let node = dot.parent!;
        while (!StyleSheet.flatten(node.props.style)?.opacity?.__getValue) {
          node = node.parent!;
        }
        return StyleSheet.flatten(node.props.style).opacity.__getValue();
      });
  const buttons: [string, ReactElement][] = [
    ['Button', <Button label="SAVE" icon="check" loading onPress={noop} />],
    ['claim', <Button tone="claim" label="SAVE" loading onPress={noop} />],
    [
      'LoginButton',
      <LoginButton provider="email" label="SAVE" loading onPress={noop} />,
    ],
  ];

  it.each(buttons)(
    '%s keeps its label, adds three dots and cannot be pressed',
    async (_, element) => {
      const tree = render(element);
      await act(async () => {});
      expect(text(tree)).toContain('SAVE');
      expect(dots(tree)).toHaveLength(3);
      expect(pressable(tree, 'SAVE').props.disabled).toBe(true);
      expect(pressable(tree, 'SAVE').props.accessibilityState).toMatchObject({
        busy: true,
      });
      act(() => tree.unmount());
    },
  );

  // Jest's Animated never advances a loop, so the test drives its value.
  it('loops 1200 ms with one more dot every 300 ms', async () => {
    const loop = jest.spyOn(Animated, 'loop');
    const timing = jest.spyOn(Animated, 'timing');
    const tree = render(buttons[0][1]);
    await act(async () => {});
    expect(loop).toHaveBeenCalledTimes(1);
    const [elapsed, config] = timing.mock.calls[0];
    expect(config).toMatchObject({ toValue: 1200, duration: 1200 });
    const seen = [0, 150, 300, 600, 900, 1199].map(ms => {
      (elapsed as Animated.Value).setValue(ms);
      return dots(tree);
    });
    expect(seen).toEqual([
      [0, 0, 0],
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
      [1, 1, 1],
    ]);
    loop.mockRestore();
    timing.mockRestore();
  });

  it('shows the three dots still with Reduce Motion', async () => {
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValueOnce(true);
    const loop = jest.spyOn(Animated, 'loop');
    const tree = render(buttons[0][1]);
    await act(async () => {});
    expect(dots(tree)).toEqual([1, 1, 1]);
    expect(loop).not.toHaveBeenCalled();
    loop.mockRestore();
  });

  it('has no dots on the reminder', () => {
    const tree = render(
      <Button tone="reminder" label="REMIND ME" loading onPress={noop} />,
    );
    expect(dots(tree)).toHaveLength(0);
  });
});

describe('touch target', () => {
  const target = (tree: ReturnType<typeof create>, label: string) =>
    tree.root
      .findAllByProps({ accessibilityLabel: label })
      .find((n: ReactTestInstance) => typeof n.props.onLayout === 'function')!;
  const layout = (
    tree: ReturnType<typeof create>,
    label: string,
    width: number,
    height: number,
  ) =>
    act(() =>
      target(tree, label).props.onLayout({
        nativeEvent: { layout: { width, height } },
      }),
    );

  it('pads a control drawn under 44dp out to 44dp', () => {
    const tree = render(
      <IconButton icon="dice" accessibilityLabel="Filter" onPress={() => {}} />,
    );
    layout(tree, 'Filter', 27, 30);
    expect(target(tree, 'Filter').props.hitSlop).toEqual({
      left: 8.5,
      right: 8.5,
      top: 7,
      bottom: 7,
    });
  });

  it('adds nothing to a control already 44dp or larger', () => {
    const tree = render(
      <Button tone="primary" label="CONTINUE" onPress={() => {}} />,
    );
    layout(tree, 'CONTINUE', 200, 48);
    expect(target(tree, 'CONTINUE').props.hitSlop).toEqual({
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
    });
  });
});
