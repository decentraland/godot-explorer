import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { AppText } from './AppText';
import { Button } from './Button';
import { CreditsBadge } from './CreditsBadge';
import { Icon } from './Icon';
import { SearchField } from './SearchField';
import { colors, control, fonts, space } from './tokens';
import { u } from './scale';
import { t } from './i18n';

/** Figma `Header`. Portrait: Title / TitleSearch / Back / BackSearch / SearchOpen / Close, with the
 * optional `Badge/Credits` (and the Ticket action next to it on Back). Landscape: Title /
 * TitleButton, where `action` is a Secondary outline button, and Back (`onBack`: the Back icon alone). Orientation follows the window unless `landscape` is set.
 * Figma Header: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=624-57
 */
export function Header({
  title,
  onBack,
  onClose,
  onSearch,
  search,
  credits,
  onTicket,
  action,
  landscape,
}: {
  title: string;
  onBack?: () => void;
  /** `Type=Close`: only the Close icon, no title (portrait). */
  onClose?: () => void;
  /** Shows the Search icon; the screen switches to `search` (SearchOpen) itself. */
  onSearch?: () => void;
  /** SearchOpen: back + the search field in place of the title. */
  search?: {
    value: string;
    onChangeText: (text: string) => void;
    onSubmit?: (text: string) => void;
    onClose: () => void;
    placeholder?: string;
    /** Defaults to true: the field opens with the keyboard up. */
    autoFocus?: boolean;
  };
  credits?: { amount: number; onPress?: () => void };
  onTicket?: () => void;
  /** `small`: the frame swaps the action to `Size=Small` (54 px), which also lowers the header. */
  action?: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    small?: boolean;
  };
  /** Forces the landscape layout (the in-world drawer is landscape whatever the window says). */
  landscape?: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const wide = landscape ?? width > height;
  if (wide && onBack) {
    return (
      <View style={styles.landscapeBack}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('APP_BACK')}
          hitSlop={u(8)}
          onPress={onBack}
        >
          <Icon name="back" size={25} />
        </Pressable>
      </View>
    );
  }
  if (wide) {
    return (
      <View style={[styles.landscape, !action?.small && styles.landscapeTall]}>
        <AppText
          variant="Header/Title Landscape"
          numberOfLines={1}
          style={styles.titleLandscape}
        >
          {title}
        </AppText>
        {action && (
          <Button
            tone="outline"
            small={action.small}
            disabled={action.disabled}
            label={action.label}
            onPress={action.onPress}
          />
        )}
      </View>
    );
  }
  if (onClose) {
    return (
      <View style={[styles.portrait, styles.closeOnly]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('APP_CLOSE')}
          hitSlop={u(8)}
          onPress={onClose}
        >
          <Icon name="close" size={30} />
        </Pressable>
      </View>
    );
  }
  if (search) {
    return (
      <View style={[styles.portrait, styles.searchOpen]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('APP_BACK')}
          hitSlop={u(8)}
          onPress={search.onClose}
        >
          <Icon name="back" size={30} />
        </Pressable>
        <View style={styles.grow}>
          <SearchField
            autoFocus={search.autoFocus ?? true}
            value={search.value}
            placeholder={search.placeholder}
            onChangeText={search.onChangeText}
            onSubmit={search.onSubmit}
          />
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.portrait, onBack && styles.portraitBack]}>
      <View style={styles.titleGroup}>
        {onBack && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('APP_BACK')}
            hitSlop={u(8)}
            onPress={onBack}
          >
            <Icon name="back" size={30} />
          </Pressable>
        )}
        <AppText numberOfLines={1} style={styles.title}>
          {title}
        </AppText>
      </View>
      <View style={styles.actions}>
        {onSearch && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('APP_SEARCH')}
            hitSlop={u(8)}
            onPress={onSearch}
          >
            <Icon name="search" size={30} />
          </Pressable>
        )}
        {onBack && onTicket && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('APP_TICKET')}
            hitSlop={u(8)}
            onPress={onTicket}
          >
            <Icon name="ticket" size={27} />
          </Pressable>
        )}
        {credits && (
          <CreditsBadge amount={credits.amount} onPress={credits.onPress} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  portrait: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingTop: space['40'],
    paddingBottom: space.lg,
    paddingHorizontal: space['2xl'],
  },
  portraitBack: { paddingBottom: space['30'] },
  searchOpen: { gap: space.lg, paddingBottom: space['20'] },
  closeOnly: { justifyContent: 'flex-start', paddingBottom: space['20'] },
  grow: { flex: 1 },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexShrink: 1,
  },
  title: {
    fontFamily: fonts.bold,
    fontSize: u(24),
    color: colors.snow,
    flexShrink: 1,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.xl },
  landscape: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: space.md,
  },
  landscapeTall: { minHeight: control.md },
  landscapeBack: { flexDirection: 'row', alignItems: 'flex-end' },
  titleLandscape: { flexShrink: 1 },
});
