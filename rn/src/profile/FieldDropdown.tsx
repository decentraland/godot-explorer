import { useState } from 'react';
import { LayoutChangeEvent, StyleSheet, View } from 'react-native';
import { Dropdown, DropdownOption, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { dropdownDirection } from './logic';

const FIELD_HEIGHT = u(34);
export function FieldDropdown({
  label,
  value,
  options,
  onChange,
  scrollY,
  screenHeight,
  open,
  onOpenChange,
}: {
  label: string;
  value: string | null;
  options: DropdownOption[];
  onChange: (value: string) => void;
  /** Scroll offset relative to the top of the screen, including the editor header. */
  scrollY: number;
  screenHeight: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [center, setCenter] = useState(0);
  const direction = dropdownDirection(center, screenHeight, scrollY);
  return (
    <View
      style={open ? styles.raised : undefined}
      onLayout={(e: LayoutChangeEvent) => {
        const { y, height } = e.nativeEvent.layout;
        setCenter(y + height - FIELD_HEIGHT / 2);
      }}
    >
      <Dropdown
        label={label}
        value={value}
        options={options}
        onChange={onChange}
        placeholder={t('PROFILE_SELECT')}
        direction={direction}
        open={open}
        onOpenChange={onOpenChange}
      />
    </View>
  );
}

const styles = StyleSheet.create({ raised: { zIndex: 50 } });
