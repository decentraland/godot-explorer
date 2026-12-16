import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Icon, IconName } from './Icon';
import { Button } from './Button';
import { colors, fonts, radius, space } from './tokens';
import { u } from './scale';

/** Figma `EmptyState` 2330:18604: an optional `purple/100` icon in a round badge filled with
 * `surface/inverse-disabled`, over a title and body. `lg` for full screens and sheet content, `sm` for side panels and landscape.
 * `actionLabel` is a code-only retry button under the text (the node has none).
 * Figma EmptyState: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=866-372
 */
export function EmptyState({
  icon,
  title,
  body,
  size = 'lg',
  actionLabel,
  onAction,
}: {
  icon?: IconName;
  title: string;
  body?: string;
  size?: 'lg' | 'sm';
  actionLabel?: string;
  onAction?: () => void;
}) {
  const small = size === 'sm';
  return (
    <View style={[styles.root, small ? styles.rootSmall : styles.rootLarge]}>
      {icon && (
        <View style={styles.badge}>
          <Icon name={icon} size={36} color={colors.purple100} />
        </View>
      )}
      <View style={[styles.text, small && styles.textSmall]}>
        <AppText
          variant={small ? 'H4' : undefined}
          style={small ? styles.copySmall : styles.title}
        >
          {title}
        </AppText>
        {body ? (
          <AppText
            variant={small ? 'Caption1' : undefined}
            style={small ? styles.copySmall : styles.body}
          >
            {body}
          </AppText>
        ) : null}
      </View>
      {actionLabel && onAction && (
        <View style={styles.action}>
          <Button label={actionLabel} onPress={onAction} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignSelf: 'center', alignItems: 'center', gap: space.lg },
  rootLarge: { width: u(312), maxWidth: '100%' },
  rootSmall: { width: u(240), maxWidth: '100%' },
  badge: {
    width: u(60),
    height: u(60),
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.snow10,
  },
  text: { alignSelf: 'stretch', gap: space['10'] },
  textSmall: { gap: space['2xs'] },
  title: {
    fontFamily: fonts.semibold,
    fontSize: u(21),
    color: colors.purple100,
    textAlign: 'center',
  },
  body: {
    fontSize: u(13),
    lineHeight: u(17),
    color: colors.purple100,
    textAlign: 'center',
  },
  // Small takes the frame's H4 and Caption1 styles, line heights included.
  copySmall: { color: colors.purple100, textAlign: 'center' },
  action: { alignSelf: 'stretch' },
});
