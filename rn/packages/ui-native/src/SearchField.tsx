import {
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  TextStyle,
  View,
} from 'react-native';
import { Icon } from './Icon';
import { colors, fonts, space, radius } from './tokens';
import { u } from './scale';
import { t } from './i18n';

/** Figma `Input/Search` (540×68: Black 40%, radius 12, `Icon/Base` search 56, Lavender Light
 * border while it holds text) with the optional back chevron of `Header` SearchOpen; `framed` only
 * widens the gap after the chevron.
 * Figma Input/Search: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=562-5083
 */
export function SearchField({
  value,
  onChangeText,
  onSubmit,
  onBack,
  placeholder = 'Search',
  autoFocus = false,
  framed = false,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit?: (text: string) => void;
  onBack?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  framed?: boolean;
}) {
  return (
    <View style={styles.row}>
      {onBack && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('APP_BACK')}
          hitSlop={8}
          onPress={onBack}
          style={[styles.back, framed && styles.backFramed]}
        >
          <Icon name="chevronLeft" size={30} strokeWidth={3.2} />
        </Pressable>
      )}
      <View style={[styles.field, value.length > 0 && styles.focused]}>
        <Icon name="search" size={28} />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          onSubmitEditing={() => onSubmit?.(value)}
          placeholder={placeholder}
          placeholderTextColor={colors.white50}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="off"
          autoFocus={autoFocus}
          style={styles.input}
        />
        {value.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('APP_CLEAR_SEARCH')}
            hitSlop={8}
            onPress={() => onChangeText('')}
          >
            <Icon name="close" size={20} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  back: { marginRight: space.md },
  backFramed: { marginRight: u(12.5) },
  field: {
    flex: 1,
    height: u(34),
    borderRadius: radius.lg,
    paddingHorizontal: space['10'],
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.black40,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  focused: { borderColor: colors.lavenderLight },
  input: {
    flex: 1,
    marginHorizontal: space.xs,
    padding: 0,
    fontFamily: fonts.medium,
    fontSize: u(15),
    color: colors.snow,
    // The field's own border marks focus: no browser focus ring on web (RN types no 'none').
    ...Platform.select({
      web: { outlineStyle: 'none' } as unknown as TextStyle,
    }),
  },
});
