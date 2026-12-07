import { Linking, Share, StyleSheet, View } from 'react-native';
import { AppText, Button, colors, IconButton, u } from '@dcl/ui-native';
import { t } from '../i18n';
import { DiscoverEvent } from './api';
import { EventBadges } from './Cards';
import { calendarUrl, eventJumpLink, formatSchedule } from './eventTime';
import { SheetShell, SheetSnap } from './SheetShell';
import {
  ActionRow,
  Byline,
  Description,
  Divider,
  Hero,
  JumpButton,
  StatRow,
} from './SheetParts';
import { eventMeta } from './stats';

const COLLAPSED = 0.545;

export const addToCalendar = (
  event: DiscoverEvent,
  start = event.startsAt,
  end = event.endsAt,
) =>
  Linking.openURL(
    calendarUrl({
      title: event.title,
      description: event.description ?? '',
      location: event.place.location
        ? t('CALENDAR_EVENT_LOCATION', { x: event.place.x, y: event.place.y })
        : '',
      start,
      end: end ?? start,
    }),
  ).catch(() => undefined);

const shareEvent = (event: DiscoverEvent) =>
  Share.share({
    message: t('SHARE_EVENT_MESSAGE', {
      event: event.title,
      link: eventJumpLink(event.id),
    }),
  }).catch(() => undefined);

/** Event sheet: live events jump in, upcoming ones set a reminder. */
export function EventSheet({
  event,
  reminder,
  downloadMb = null,
  now,
  initial,
  onClose,
  onJumpIn,
  onReminder,
}: {
  event: DiscoverEvent;
  reminder: boolean;
  downloadMb?: number | null;
  now: number;
  initial?: SheetSnap;
  onClose: () => void;
  onJumpIn: () => void;
  onReminder: (on: boolean) => void;
}) {
  const meta = eventMeta(event);
  const offset = new Date().getTimezoneOffset();
  return (
    <SheetShell
      fraction={COLLAPSED}
      initial={initial}
      onClose={onClose}
      footer={
        <ActionRow>
          <IconButton
            big
            icon="share"
            accessibilityLabel={t('COMMON_SHARE')}
            onPress={() => shareEvent(event)}
          />
          <IconButton
            big
            icon="calendar"
            accessibilityLabel={t('EVENT_ADD_TO_CALENDAR')}
            onPress={() => addToCalendar(event)}
          />
          {event.live ? (
            <JumpButton onPress={onJumpIn} />
          ) : (
            <View style={styles.remind}>
              <Button
                tone="reminder"
                selected={reminder}
                icon={reminder ? 'check' : 'notification'}
                label={t(reminder ? 'EVENTS_REMINDER_SET' : 'EVENTS_REMIND_ME')}
                onPress={() => onReminder(!reminder)}
                fullWidth
              />
            </View>
          )}
        </ActionRow>
      }
    >
      {snap => (
        <View>
          <View>
            <AppText
              variant="title"
              numberOfLines={snap === 'expanded' ? undefined : 2}
              style={styles.title}
            >
              {event.title}
            </AppText>
            <Byline creator={event.creator} />
          </View>
          <Hero
            image={event.image}
            downloadMb={downloadMb}
            style={
              snap === 'expanded' ? styles.heroExpanded : styles.heroCollapsed
            }
          >
            <EventBadges event={event} now={now} showFeatured />
          </Hero>
          <StatRow
            cells={meta}
            layout={meta.length === 3 ? 'thirds' : 'ends'}
            style={
              snap === 'expanded' ? styles.statsExpanded : styles.statsCollapsed
            }
          />
          {snap === 'expanded' ? (
            <View>
              <Divider />
              {event.description ? (
                <Description text={event.description} />
              ) : null}
              {event.schedule?.length ? <Divider /> : null}
              {event.schedule?.map(slot => (
                <View key={slot.start} style={styles.slot}>
                  <AppText variant="Caption2" style={styles.slotText}>
                    {formatSchedule(slot.start, slot.end, offset)}
                  </AppText>
                  <IconButton
                    big
                    icon="calendar"
                    accessibilityLabel={t('EVENT_ADD_TO_CALENDAR')}
                    onPress={() => addToCalendar(event, slot.start, slot.end)}
                  />
                </View>
              ))}
            </View>
          ) : null}
        </View>
      )}
    </SheetShell>
  );
}

const styles = StyleSheet.create({
  // The frame's line, so an emoji in the title does not make it taller.
  title: { lineHeight: u(25.5) },
  heroCollapsed: { marginTop: u(14) },
  heroExpanded: { marginTop: u(15) },
  statsCollapsed: { marginTop: u(16) },
  statsExpanded: { marginTop: u(16) },
  remind: { flex: 1 },
  slot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: u(10),
  },
  slotText: { color: colors.pearl },
});
