import { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { PressableBase } from './internal/PressableBase';
import { color, colors, space } from './tokens';
import { u } from './scale';

/** Collapsible list group header (e.g. ONLINE (2) in the friends list): chevron, caps title and an
 * optional count; `children` show while `expanded`.
 * Figma Section/Collapsible: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1079-18
 */
export function SectionCollapsible({
  title,
  count,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  /** Shown as "(n)" after the title. */
  count?: number;
  expanded: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  return (
    <View>
      <PressableBase
        accessibilityLabel={title}
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={pressed => [styles.header, pressed && styles.pressed]}
      >
        <View style={[styles.chevron, !expanded && styles.collapsed]}>
          <Icon name="sectionChevron" size={10} color={color.icon.default} />
        </View>
        <View style={styles.text}>
          <AppText variant="Tag/Label" style={styles.title}>
            {title}
          </AppText>
          {count !== undefined && (
            <AppText variant="Tag/Label" style={styles.count}>
              ({count})
            </AppText>
          )}
        </View>
      </PressableBase>
      {expanded && children}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space['10'],
    paddingVertical: space.sm,
  },
  pressed: { opacity: 0.7 },
  // Figma's 17x20 chevron frame (no variable); collapsed flips it, as the component does.
  chevron: {
    width: u(8.5),
    height: u(10),
    alignItems: 'center',
    justifyContent: 'center',
  },
  collapsed: { transform: [{ scaleY: -1 }] },
  text: { flexDirection: 'row', alignItems: 'center', gap: space['3xs'] },
  title: { color: color.text.primary },
  count: { color: colors.iconHud },
});
