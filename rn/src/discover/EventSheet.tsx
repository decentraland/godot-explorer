import { useState } from 'react';
import {
  Linking,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  Button,
  Description,
  Divider,
  EventDateRow,
  EventVenueRow,
  IconButton,
  SheetTitle,
  u,
  space,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { DiscoverEvent } from './api';
import { EventBadges } from './Cards';
import { calendarUrl, eventJumpLink, formatSchedule } from './eventTime';
import { SheetShell, SheetSnap } from './SheetShell';
import { Byline, Hero, JumpButton, StatRow } from './SheetParts';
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
  // Only a title of two lines makes the collapsed sheet taller, by that line, so the info is not cut.
  const { height } = useWindowDimensions();
  const [titleHeight, setTitleHeight] = useState(0);
  const lines = Math.round(titleHeight / u(25.5));
  const extra = lines > 1 ? (lines - 1) * u(25.5) : 0;
  const offset = new Date().getTimezoneOffset();
  // As 1.x, dates already started are not listed.
  const upcoming = (event.schedule ?? []).filter(slot => slot.start >= now);
  return (
    <SheetShell
      fraction={COLLAPSED + extra / height}
      initial={initial}
      onClose={onClose}
      footer={
        <>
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
        </>
      }
    >
      {snap => (
        <View>
          <View>
            <SheetTitle
              title={event.title}
              numberOfLines={snap === 'expanded' ? undefined : 2}
              onHeight={setTitleHeight}
            />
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
            <View style={styles.more}>
              {event.description ? (
                <>
                  <Divider />
                  <View style={[styles.section, styles.about]}>
                    <Description
                      label={t('COMMON_DESCRIPTION')}
                      text={event.description}
                    />
                  </View>
                </>
              ) : null}
              {upcoming.length ? (
                <>
                  <Divider />
                  <View style={styles.section}>
                    {upcoming.map((slot, i) => {
                      const { day, time } = formatSchedule(
                        slot.start,
                        slot.end,
                        offset,
                      );
                      return (
                        <EventDateRow
                          key={i}
                          day={day}
                          time={time}
                          calendarLabel={t('EVENT_ADD_TO_CALENDAR')}
                          onAddToCalendar={() =>
                            addToCalendar(event, slot.start, slot.end)
                          }
                        />
                      );
                    })}
                  </View>
                </>
              ) : null}
              <Divider />
              <View style={styles.section}>
                <EventVenueRow
                  venue={event.venue}
                  location={
                    event.place.world
                      ? event.place.location
                      : `(${event.place.x},${event.place.y})`
                  }
                  jumpInLabel={t('COMMON_JUMP_IN')}
                  onJumpIn={onJumpIn}
                />
              </View>
            </View>
          ) : null}
        </View>
      )}
    </SheetShell>
  );
}

const styles = StyleSheet.create({
  heroCollapsed: { marginTop: u(14) },
  heroExpanded: { marginTop: space['30'] },
  statsCollapsed: { marginTop: space.xl },
  statsExpanded: { marginTop: u(14) },
  remind: { flex: 1 },
  // Figma Dates / location blocks: a top rule, 40 px padding, rows 32 px apart.
  section: { paddingVertical: space['40'], gap: space.xl },
  // Figma More Info: 40 px under the stats, then ruled blocks (description, dates, venue).
  more: { marginTop: space['40'] },
  about: { gap: 0 },
});
