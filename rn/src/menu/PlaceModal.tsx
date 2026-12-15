import { Pressable, StyleSheet, View } from 'react-native';
import { PlaceModalLandscape, PlaceModalAction, u } from '@dcl/ui-native';
import type { DiscoverEvent, Place } from '../discover/api';
import { eventBadge, eventTime } from '../discover/eventTags';
import { mockArt } from '../discover/Thumb';
import { t } from '../i18n';
import { ArtFill } from './ArtFill';

export type ModalTarget =
  | { kind: 'place'; place: Place }
  | { kind: 'event'; event: DiscoverEvent; featured: boolean };

type Cta = 'jump' | 'remind' | 'set' | 'signIn';

/** Live events and places jump in; upcoming events set a reminder (guests are asked to sign in). */
export function ctaFor(
  target: ModalTarget,
  reminderSet: boolean,
  guest: boolean,
): Cta {
  if (target.kind === 'place' || target.event.live) {
    return 'jump';
  }
  if (guest) {
    return 'signIn';
  }
  return reminderSet ? 'set' : 'remind';
}

const ACTION: Record<Cta, { kind: PlaceModalAction['kind']; label: string }> = {
  jump: { kind: 'jumpIn', label: 'MENU_JUMP_IN' },
  remind: { kind: 'remindMe', label: 'MENU_REMIND_ME' },
  set: { kind: 'reminderSet', label: 'MENU_REMINDER_SET' },
  signIn: { kind: 'remindMe', label: 'MENU_SIGN_IN_FOR_REMINDERS' },
};

export function PlaceModal({
  target,
  now,
  reminderSet,
  guest,
  onClose,
  onJumpIn,
  onToggleReminder,
}: {
  target: ModalTarget;
  now: number;
  reminderSet: boolean;
  guest: boolean;
  onClose: () => void;
  onJumpIn: (place: Place) => void;
  onToggleReminder: () => void;
}) {
  const isEvent = target.kind === 'event';
  const event = isEvent ? target.event : null;
  const place = isEvent ? target.event.place : target.place;
  const title = isEvent ? target.event.title : target.place.title;
  const creator = isEvent ? target.event.creator : target.place.creator;
  const image = isEvent ? target.event.image : target.place.image;
  const cta = ctaFor(target, reminderSet, guest);
  const badge = event
    ? eventBadge(event, target.kind === 'event' && target.featured)
    : null;

  return (
    <View style={styles.scrim}>
      <Pressable
        accessibilityLabel={t('MENU_CLOSE')}
        style={StyleSheet.absoluteFill}
        onPress={onClose}
      />
      <View style={styles.card} accessibilityViewIsModal>
        <PlaceModalLandscape
          imageUri={image}
          art={mockArt(image) ?? (image ? undefined : <ArtFill seed={title} />)}
          title={title}
          byLabel={t('MENU_BY_MODAL')}
          creator={creator}
          time={event ? eventTime(event, now) : undefined}
          featured={badge?.type === 'featured' ? badge.label : undefined}
          trending={badge?.type === 'trending' ? badge.label : undefined}
          action={{
            kind: ACTION[cta].kind,
            label: t(ACTION[cta].label as 'MENU_JUMP_IN'),
            disabled: cta === 'signIn',
            onPress: cta === 'jump' ? () => onJumpIn(place) : onToggleReminder,
          }}
          onClose={onClose}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(22,21,24,0.62)',
  },
  card: { width: u(530) },
});
