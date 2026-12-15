import { act, create } from 'react-test-renderer';
import { EventCard } from '../src/discover/Cards';
import { eventBadge, eventTime } from '../src/discover/eventTags';
import { t } from '../src/i18n';
import { PlaceModal } from '../src/menu/PlaceModal';
import { MOCK_NOW, mockEvents } from '../src/menu/mockData';

const base = mockEvents[1];
const strings = (tree: ReturnType<typeof create>) =>
  tree.root
    .findAll(n => typeof n.props.children === 'string')
    .map(n => n.props.children as string);

function card(event: typeof base) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <EventCard event={event} now={MOCK_NOW} onPress={jest.fn()} />,
    );
  });
  return strings(tree);
}

function modal(event: typeof base, featured: boolean) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <PlaceModal
        target={{ kind: 'event', event, featured }}
        now={MOCK_NOW}
        reminderSet={false}
        guest={false}
        onClose={jest.fn()}
        onJumpIn={jest.fn()}
        onToggleReminder={jest.fn()}
      />,
    );
  });
  return strings(tree);
}

describe('event tags', () => {
  it('Trending wins over Featured, live or not', () => {
    for (const live of [true, false]) {
      const event = { ...base, live, trending: true, featured: true };
      expect(eventBadge(event, true)?.type).toBe('trending');
    }
    expect(eventBadge({ ...base, trending: false }, true)?.type).toBe(
      'featured',
    );
    expect(eventBadge({ ...base, trending: false }, false)).toBeNull();
  });

  it('time tag is LIVE with no count (reminders are not users), or the countdown', () => {
    expect(eventTime({ ...base, live: true, attendees: 7 }, MOCK_NOW)).toEqual({
      kind: 'live',
      label: t('DISCOVER_LIVE'),
    });
    expect(eventTime({ ...base, live: false }, MOCK_NOW).label).toMatch(/IN/);
  });

  it.each([
    [
      'live, trending and featured',
      { live: true, trending: true, featured: true },
    ],
    [
      'upcoming, trending and featured',
      { live: false, trending: true, featured: true },
    ],
    ['upcoming and featured', { live: false, trending: false, featured: true }],
    [
      'upcoming and ordinary',
      { live: false, trending: false, featured: false },
    ],
  ])('the card and its modal show the same tag: %s', (_, flags) => {
    const event = { ...base, ...flags };
    const tags = [t('DISCOVER_TRENDING'), t('EVENT_FEATURED')];
    const onCard = card(event).filter(s => tags.includes(s));
    const onModal = modal(event, flags.featured).filter(s => tags.includes(s));
    expect(onModal).toEqual(onCard);
  });
});
