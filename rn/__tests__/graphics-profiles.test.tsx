import { ScrollView, StyleSheet, Text } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { alpha, colors, u } from '@dcl/ui-native';
import { setCoreForTests } from '../src/core';
import { resetCoreEventsForTests } from '../src/core/events';
import { createMockCore } from '../src/core/mock';
import { createMockBus } from '../src/core/mock/emitter';
import { SettingKey, SettingValue } from '../src/core/native';
import { setLocale } from '../src/i18n';
import { createCoreSettingsApi } from '../src/settings/coreApi';
import {
  GraphicsSection,
  profileOptions,
} from '../src/settings/GraphicsSection';
import { useSettings } from '../src/settings/useSettings';

afterEach(() => {
  setLocale('en');
  setCoreForTests(undefined);
  resetCoreEventsForTests();
});

it.each([
  ['en', 'Very Low', 'Low', 'Medium', 'High'],
  ['es', 'Muy bajo', 'Bajo', 'Medio', 'Alto'],
  ['pt_BR', 'Bem baixo', 'Baixo', 'Médio', 'Alto'],
])('lists the four engine presets in %s', (locale, ...labels) => {
  setLocale(locale);
  expect(profileOptions()).toEqual(
    labels.map((label, index) => ({ value: String(index), label })),
  );
});

it('shows Very Low on engine updates and commits zero when selected manually', async () => {
  const bus = createMockBus();
  const core = createMockCore();
  const setSetting = jest.fn(core.setSetting);
  setCoreForTests({ ...core, addListener: bus.add, setSetting });
  const api = createCoreSettingsApi();
  function Graphics() {
    return <GraphicsSection m={useSettings(api)} />;
  }
  let tree!: ReactTestRenderer;
  const profile = () => tree.root.findByProps({ label: 'Graphic Profiles' });
  const control = (label: string) =>
    tree.root.findAllByProps({ accessibilityLabel: label })[0];
  const press = (label: string) =>
    act(async () => {
      control(label).props.onPress();
    });

  await act(async () => {
    tree = create(<Graphics />);
  });
  const key = SettingKey.GraphicProfile;
  const value = new SettingValue.Int(0n);
  await act(async () => {
    core.setSetting(key, value, false);
    bus.emit(listener => listener.settingsChanged({ key, value }));
  });
  const helperStyle = () =>
    StyleSheet.flatten(
      profile()
        .findAllByType(Text)
        .find(n => n.props.children === profile().props.helper)!.props.style,
    );
  expect(profile().props.disabled).toBe(true);
  expect(profile().findByProps({ children: 'Very Low' })).toBeDefined();
  expect(helperStyle()).toMatchObject({
    fontSize: u(10),
    color: alpha['gray-30'],
  });
  await press('Dynamic Graphics');
  expect(profile().props.disabled).toBe(false);
  expect(helperStyle()).toMatchObject({ fontSize: u(10), color: colors.gray });
  expect(profile().findByProps({ children: 'Very Low' })).toBeDefined();
  await press('Graphic Profiles');
  const menu = profile().findByType(ScrollView);
  const list = StyleSheet.flatten(menu.parent!.props.style);
  const gap = StyleSheet.flatten(menu.props.contentContainerStyle).gap;
  const row = StyleSheet.flatten(control('High').props.style);
  expect(list.maxHeight - 2 * (list.padding + list.borderWidth)).toBeCloseTo(
    4 * row.height + 3 * gap,
  );
  await press('High');
  expect(setSetting).toHaveBeenCalledWith(key, new SettingValue.Int(3n), true);
  await press('Graphic Profiles');
  await press('Very Low');
  expect(setSetting).toHaveBeenLastCalledWith(key, value, true);
  await act(async () => tree.unmount());
  await act(async () => {
    tree = create(<Graphics />);
  });
  expect(profile().findByProps({ children: 'Very Low' })).toBeDefined();
  await press('Graphic Profiles');
  expect(control('Very Low').props.accessibilityState.selected).toBe(true);
  await press('Dynamic Graphics');
  expect(control('Graphic Profiles').props.accessibilityState).toMatchObject({
    disabled: true,
    expanded: false,
  });
  await press('Dynamic Graphics');
  expect(control('Graphic Profiles').props.accessibilityState).toMatchObject({
    disabled: false,
    expanded: false,
  });
  await act(async () => tree.unmount());
});
