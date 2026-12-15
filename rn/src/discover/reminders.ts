import { syncEventReminder } from '../notifications/push';
import type { DiscoverEvent } from './api';
import { setReminded } from './catalog';
import { eventJumpLink } from './eventTime';

/** Sets or clears the reminder of an event: the service first, then what the app remembers and the
 * OS notification. Rejects when the service does, leaving both untouched. */
export async function toggleEventReminder(
  api: { setReminder(eventId: string, on: boolean): Promise<void> },
  event: Pick<DiscoverEvent, 'id' | 'title' | 'startsAt'>,
  on: boolean,
): Promise<void> {
  await api.setReminder(event.id, on);
  setReminded(event.id, on);
  await syncEventReminder(event, on, eventJumpLink(event.id)).catch(() => {});
}
