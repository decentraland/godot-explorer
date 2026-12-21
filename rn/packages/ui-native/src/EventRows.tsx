import { StyleSheet, Text, View } from 'react-native';
import { AppText } from './AppText';
import { IconButton } from './IconButton';
import { colors, fonts, space } from './tokens';
import { u } from './scale';

/** One date of an event sheet ("Mon, Jan 19. 04:10pm to 06:10pm"): the day in Pearl, the time in
 * Lavender Light, and a 32 dp `Button/Discover` that adds it to the calendar. Figma draws it in the
 * expanded event sheet ("Day"), not as a component.
 */
export function EventDateRow({
  day,
  time,
  calendarLabel,
  onAddToCalendar,
}: {
  day: string;
  time: string;
  calendarLabel: string;
  onAddToCalendar: () => void;
}) {
  return (
    <View style={styles.row}>
      <AppText style={styles.line}>
        {day} <Text style={styles.accent}>{time}</Text>
      </AppText>
      <IconButton
        big
        size={32}
        icon="calendar"
        accessibilityLabel={calendarLabel}
        onPress={onAddToCalendar}
      />
    </View>
  );
}

/** Where an event happens: the venue in Semi Bold, then its location (a world, or the coordinates)
 * in Lavender Light, on one line, and the 32 dp JumpIn square. Figma draws it in the expanded event
 * sheet, not as a component.
 */
export function EventVenueRow({
  venue,
  location,
  jumpInLabel,
  onJumpIn,
}: {
  venue?: string;
  location: string;
  jumpInLabel: string;
  onJumpIn: () => void;
}) {
  return (
    <View style={styles.row}>
      <AppText style={[styles.line, styles.where]} numberOfLines={1}>
        {venue ? <Text style={styles.venue}>{`${venue} `}</Text> : null}
        <Text style={styles.accent}>{location}</Text>
      </AppText>
      <IconButton
        variant="primary"
        size={32}
        icon="jumpIn"
        accessibilityLabel={jumpInLabel}
        onPress={onJumpIn}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  line: {
    flexShrink: 1,
    fontSize: u(11),
    lineHeight: u(26.75),
    color: colors.pearl,
  },
  accent: { color: colors.lavenderLight },
  where: { flex: 1 },
  venue: { fontFamily: fonts.semibold },
});
