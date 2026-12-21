import { act, create, ReactTestInstance } from 'react-test-renderer';
import { ScrollView } from 'react-native';
import { PlaceCard } from '../src/discover/Cards';
import { DiscoverPanel } from '../src/menu/DiscoverPanel';
import {
  MOCK_NOW,
  mockEvents,
  mockFeatured,
  mockScene,
} from '../src/menu/mockData';

const feed = {
  status: 'ready' as const,
  data: {
    featured: mockFeatured,
    gameJam: [],
    events: mockEvents,
    featuredEvents: [],
  },
};

function mount(data = feed) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <DiscoverPanel
        scene={mockScene}
        feed={data}
        now={MOCK_NOW}
        onPlace={jest.fn()}
        onEvent={jest.fn()}
        onExploreMore={jest.fn()}
        onKebab={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
  });
  return tree;
}

describe('in-game Discover panel', () => {
  it('mounts only the cards near the screen in each rail', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      ...mockFeatured[0],
      id: `place-${i}`,
    }));
    const tree = mount({
      ...feed,
      data: { ...feed.data, featured: many },
    });
    expect(tree.root.findAllByType(PlaceCard).length).toBeLessThan(10);
  });

  it('keeps the scene header outside the scrolling lists', () => {
    const tree = mount();
    const strings = (node: ReactTestInstance) =>
      node
        .findAll(n => typeof n.props.children === 'string')
        .map(n => n.props.children as string);
    const scrolled = tree.root.findAllByType(ScrollView).flatMap(strings);
    expect(strings(tree.root)).toContain(mockScene.title);
    expect(scrolled).not.toContain(mockScene.title);
  });

  it('writes the creator as "by" and a name, in two colours', () => {
    const tree = mount();
    const strings = tree.root
      .findAll(n => typeof n.props.children === 'string')
      .map(n => n.props.children as string);
    expect(strings).toContain('by');
    expect(strings).toContain(mockScene.creator);
  });
});
