import { act, create } from 'react-test-renderer';
import { NavProvider, useNav, Nav } from '../src/app/NavProvider';
import { visibleRoutes } from '../src/app/navReducer';
import { PLACES } from '../src/discover/mockData';
import { useJumpIn } from '../src/discover/sheetHooks';

jest.mock('@dcl/ui-native', () => ({
  ...jest.requireActual('@dcl/ui-native'),
  useToast: () => jest.fn(),
}));
jest.mock('../src/modals/destination', () => ({
  enterPlaceChecked: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../src/discover/history', () => ({ recordPlayed: jest.fn() }));
jest.mock('../src/platform/orientation', () => ({ setOrientation: jest.fn() }));

const { setOrientation } = jest.requireMock('../src/platform/orientation');

let nav!: Nav;
let jump!: ReturnType<typeof useJumpIn>;
function Probe() {
  nav = useNav();
  jump = useJumpIn();
  return null;
}

describe('jumping in from a sheet route', () => {
  it('stacks the world on top and never turns the phone itself', async () => {
    act(() => {
      create(
        <NavProvider>
          <Probe />
        </NavProvider>,
      );
    });
    act(() => nav.push({ name: 'placeDetail', params: { placeId: 'meta' } }));
    await act(async () => {
      await jump(PLACES[0]);
    });
    const names = nav.state.stack.map(route => route.name);
    expect(names[names.length - 1]).toBe('world');
    expect(names.filter(name => name === 'world')).toHaveLength(1);
    expect(visibleRoutes(nav.state).map(route => route.name)).toEqual([
      'world',
    ]);
    expect(setOrientation).not.toHaveBeenCalled();
  });
});
