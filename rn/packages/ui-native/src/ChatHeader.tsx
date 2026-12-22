import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Icon, IconName } from './Icon';
import { PressableBase } from './internal/PressableBase';
import { alpha, color, colors, radius, space } from './tokens';
import { u } from './scale';

/** `default` is the chat's own header; the `focus*` types are the chat beside a video in Focus
 * Mode, where the action collapses or expands the chat instead of opening the menu. */
export type ChatHeaderType =
  | 'default'
  | 'focusLandscape'
  | 'focusLandscapeCollapsed'
  | 'focusPortrait'
  | 'focusPortraitCollapsed';

const BIG_BOX = u(36);
/** The width of the collapsed `focusLandscapeCollapsed` strip: its padding and the action button. */
export const CHAT_STRIP_WIDTH = space.sm + BIG_BOX;

const ACTION_ICON: Record<ChatHeaderType, IconName> = {
  default: 'menuDot',
  focusLandscape: 'chevronRight',
  focusLandscapeCollapsed: 'chevronLeft',
  focusPortrait: 'chevronDown',
  focusPortraitCollapsed: 'chevronUp',
};

/** The top bar of the chat: the channel (the Nearby logo and its title) and, when `onAction` is
 * given, an action button, `Button/Filter` without background (`default` hides it in Figma). `big` is
 * the vertical-mode size; the Focus types are always big. Width comes from the container;
 * `focusLandscapeCollapsed` is a strip that fills the height.
 * Figma Chat/Header: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1243-135
 */
export function ChatHeader({
  title,
  onAction,
  actionLabel,
  type = 'default',
  size = 'small',
}: {
  title: string;
  type?: ChatHeaderType;
  size?: 'small' | 'big';
} & (
  | {
      onAction: () => void;
      /** What the action does (open the menu, collapse, expand), already translated. */
      actionLabel: string;
    }
  | { onAction?: undefined; actionLabel?: undefined }
)) {
  const big = size === 'big' || type !== 'default';
  const box = big ? BIG_BOX : u(24);
  const strip = type === 'focusLandscapeCollapsed';
  return (
    <View
      style={[
        styles.bar,
        !strip && { height: box },
        styles[type],
        type === 'default' && big && styles.defaultBig,
      ]}
    >
      {!strip && (
        <View style={styles.channel}>
          <Icon name="nameLogo" size={big ? 18 : 14} />
          <AppText variant={big ? 'H4' : 'B5'} style={styles.title}>
            {title}
          </AppText>
        </View>
      )}
      {onAction && actionLabel !== undefined && (
        <PressableBase
          onPress={onAction}
          accessibilityLabel={actionLabel}
          style={() => [styles.action, { width: box, height: box }]}
        >
          {pressed => (
            <Icon
              name={ACTION_ICON[type]}
              size={big ? 26.67 : 17.78}
              color={pressed ? colors.lavenderLight : colors.snow}
            />
          )}
        </PressableBase>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: space.sm,
  },
  channel: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  title: { color: color.text.primary },
  action: { alignItems: 'center', justifyContent: 'center' },
  default: {
    borderTopLeftRadius: radius.sm,
    borderTopRightRadius: radius.sm,
    backgroundColor: alpha['shadow-90'],
  },
  defaultBig: {
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
  },
  focusLandscape: { backgroundColor: colors.black },
  focusLandscapeCollapsed: {
    alignSelf: 'flex-start',
    flex: 1,
    justifyContent: 'flex-start',
    backgroundColor: colors.black,
  },
  // Each side on its own: the bar's `paddingLeft` would win over a `paddingHorizontal`.
  focusPortrait: {
    paddingLeft: space.lg,
    paddingRight: space.lg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    backgroundColor: colors.black,
  },
  focusPortraitCollapsed: {
    paddingLeft: space.lg,
    paddingRight: space.lg,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    backgroundColor: colors.black,
  },
});
