import { Animated, BackHandler, Pressable } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavProvider, useNav } from '../src/app/NavProvider';
import { PLACES } from '../src/discover/mockData';
import { PlaceSheet } from '../src/discover/PlaceSheet';

const metrics = {
  frame: { x: 0, y: 0, width: 360, height: 800 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const noop = () => {};
const detail = {
  place: PLACES.find(place => place.id === 'meta')!,
  favorite: false,
  vote: null,
  downloadMb: null,
};

// The app's order: the nav stack owns the sheet's route, and the sheet closes through `pop`.
function Harness() {
  const nav = useNav();
  return nav.route.name === 'placeDetail' ? (
    <PlaceSheet
      detail={detail}
      initial="collapsed"
      onClose={nav.pop}
      onJumpIn={noop}
      onShare={noop}
      onFavorite={noop}
      onVote={noop}
    />
  ) : (
    <Pressable
      accessibilityLabel="open"
      onPress={() =>
        nav.push({ name: 'placeDetail', params: { placeId: 'meta' } })
      }
    />
  );
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('Android back slides the sheet down, then pops it, with the nav stack listening too', async () => {
  // RN calls the listener registered last first, and the first to return true ends the chain.
  const handlers: Array<() => boolean> = [];
  const listen = jest
    .spyOn(BackHandler, 'addEventListener')
    .mockImplementation(((_: string, handler: () => boolean) => {
      handlers.push(handler);
      return { remove: () => handlers.splice(handlers.indexOf(handler), 1) };
    }) as never);
  const press = () => {
    for (let i = handlers.length - 1; i >= 0; i--) {
      if (handlers[i]()) {
        return true;
      }
    }
    return false;
  };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>
        <NavProvider>
          <Harness />
        </NavProvider>
      </SafeAreaProvider>,
    );
  });
  const onSheet = () =>
    tree.root.findAll(n => n.props.accessibilityLabel === 'JUMP IN').length > 0;
  act(() =>
    tree.root.findByProps({ accessibilityLabel: 'open' }).props.onPress(),
  );
  await act(async () => {});
  act(() => jest.advanceTimersByTime(3000));
  expect(onSheet()).toBe(true);

  const moves = [
    jest.spyOn(Animated, 'spring'),
    jest.spyOn(Animated, 'timing'),
  ];
  let taken = false;
  act(() => {
    taken = press();
  });
  expect(taken).toBe(true);
  expect(onSheet()).toBe(true);
  const seen = new Set<number>();
  moves.forEach(move =>
    move.mock.calls.forEach(([value]) =>
      (value as Animated.Value).addListener(({ value: y }) => seen.add(y)),
    ),
  );
  for (let i = 0; i < 200 && onSheet(); i++) {
    act(() => jest.advanceTimersByTime(16));
  }
  expect(onSheet()).toBe(false);
  const end = Math.max(...seen);
  expect([...seen].filter(y => y > 300 && y < end).length).toBeGreaterThan(5);
  moves.forEach(move => move.mockRestore());
  listen.mockRestore();
});
