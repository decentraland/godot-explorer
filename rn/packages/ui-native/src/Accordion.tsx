import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { colors, radius, space } from './tokens';
import { u } from './scale';

/** Question row that opens to show its answer (the Credits FAQ). `onToggle` flips `expanded`.
 * Figma Accordion: https://www.figma.com/design/Jis8xv58qaDNy53OCGLeoh/Design-System-Mobile?node-id=1308-34
 */
export function Accordion({
  question,
  answer,
  expanded,
  onToggle,
}: {
  question: string;
  answer: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={question}
      accessibilityState={{ expanded }}
      onPress={onToggle}
      style={styles.row}
    >
      <View style={styles.title}>
        <AppText variant="H3" style={styles.question}>
          {question}
        </AppText>
        <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={20} />
      </View>
      {expanded && <AppText variant="Caption1">{answer}</AppText>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingVertical: space.lg,
    paddingHorizontal: space['20'],
    gap: u(11),
    borderWidth: u(0.5),
    borderColor: colors.gray,
    borderRadius: radius.sm,
  },
  title: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  question: { flexShrink: 1 },
});
