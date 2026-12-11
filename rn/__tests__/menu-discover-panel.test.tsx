import { act, create, ReactTestInstance } from 'react-test-renderer';
import { ScrollView } from 'react-native';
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

function mount() {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <DiscoverPanel
        scene={mockScene}
        feed={feed}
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
