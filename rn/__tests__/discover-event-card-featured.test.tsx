import { act, create } from 'react-test-renderer';
import { EventCard } from '../src/discover/Cards';
import { t } from '../src/i18n';
import { MOCK_NOW, mockEvents } from '../src/menu/mockData';

function texts(event: (typeof mockEvents)[number]) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <EventCard event={event} now={MOCK_NOW} onPress={jest.fn()} />,
    );
  });
  return tree.root
    .findAll(n => typeof n.props.children === 'string')
    .map(n => n.props.children as string);
}

describe('EventCard', () => {
  const upcoming = { ...mockEvents[1], trending: false };

  it('shows Featured on a featured event that is not trending', () => {
    expect(texts({ ...upcoming, featured: true })).toContain(
      t('EVENT_FEATURED'),
    );
  });

  it('shows Trending in its place when the event is also trending', () => {
    const shown = texts({ ...upcoming, featured: true, trending: true });
    expect(shown).toContain(t('DISCOVER_TRENDING'));
    expect(shown).not.toContain(t('EVENT_FEATURED'));
  });

  it('shows neither for an ordinary event', () => {
    const shown = texts({ ...upcoming, featured: false });
    expect(shown).not.toContain(t('EVENT_FEATURED'));
    expect(shown).not.toContain(t('DISCOVER_TRENDING'));
  });
});
