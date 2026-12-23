import { act, create, ReactTestInstance } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Button, ScreenshotCard } from '@dcl/ui-native';
import { BugReportModal } from '../src/menu/BugReportModal';
import type { BugForm } from '../src/menu/bugReport';

const metrics = {
  frame: { x: 0, y: 0, width: 360, height: 640 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

type Tree = ReturnType<typeof create>;
const mounted: Tree[] = [];
afterEach(() => mounted.splice(0).forEach(t => act(() => t.unmount())));

const flush = () => act(async () => undefined);

async function mount(props: Partial<Parameters<typeof BugReportModal>[0]>) {
  const onSubmit = jest.fn((_: BugForm) => Promise.resolve());
  let tree!: Tree;
  await act(async () => {
    tree = create(
      <SafeAreaProvider initialMetrics={metrics}>
        <BugReportModal onSubmit={onSubmit} onClose={() => {}} {...props} />
      </SafeAreaProvider>,
    );
  });
  mounted.push(tree);
  return { tree, onSubmit };
}

const pressables = (tree: Tree, label: string) =>
  tree.root
    .findAllByProps({ accessibilityLabel: label })
    .filter((n: ReactTestInstance) => typeof n.props.onPress === 'function');

const press = (tree: Tree, label: string, index = 0) =>
  act(async () => pressables(tree, label)[index].props.onPress());

const tiles = (tree: Tree) => {
  const cards = tree.root.findAllByType(ScreenshotCard);
  const photos = cards.filter(c => c.props.image !== undefined).length;
  return { photos, adds: cards.length - photos };
};

describe('bug report screenshots', () => {
  it('shows the block outside a world, with two + tiles and no capture', async () => {
    const { tree } = await mount({});
    expect(tiles(tree)).toEqual({ photos: 0, adds: 2 });
  });

  it('opens with the world capture in slot 1 and a + in slot 2', async () => {
    const { tree } = await mount({ capture: async () => 'file:///world.jpg' });
    expect(tiles(tree)).toEqual({ photos: 1, adds: 1 });
  });

  it('+ calls the picker and the picked image becomes a tile', async () => {
    const pick = jest.fn().mockResolvedValue('file:///gallery.jpg');
    const { tree } = await mount({ pick });
    await press(tree, 'Add screenshot');
    expect(pick).toHaveBeenCalledTimes(1);
    expect(tiles(tree)).toEqual({ photos: 1, adds: 1 });
  });

  it('a cancelled picker leaves the tiles as they were', async () => {
    const { tree } = await mount({ pick: async () => null });
    await press(tree, 'Add screenshot');
    expect(tiles(tree)).toEqual({ photos: 0, adds: 2 });
  });

  it('deletes the automatic capture and replaces it with a picked image', async () => {
    const pick = jest.fn().mockResolvedValue('file:///gallery.jpg');
    const { tree, onSubmit } = await mount({
      capture: async () => 'file:///world.jpg',
      pick,
    });
    await press(tree, 'Remove screenshot');
    expect(tiles(tree)).toEqual({ photos: 0, adds: 2 });
    await press(tree, 'Add screenshot');
    expect(tiles(tree)).toEqual({ photos: 1, adds: 1 });
    await submit(tree);
    expect(onSubmit.mock.calls[0][0].screenshots).toEqual([
      'file:///gallery.jpg',
    ]);
  });

  it('holds at most two: the + goes once both are taken', async () => {
    const pick = jest.fn().mockResolvedValue('file:///gallery.jpg');
    const { tree, onSubmit } = await mount({
      capture: async () => 'file:///world.jpg',
      pick,
    });
    await press(tree, 'Add screenshot');
    expect(tiles(tree)).toEqual({ photos: 2, adds: 0 });
    await submit(tree);
    expect(onSubmit.mock.calls[0][0].screenshots).toEqual([
      'file:///world.jpg',
      'file:///gallery.jpg',
    ]);
  });

  it('sends none when nothing is attached', async () => {
    const { tree, onSubmit } = await mount({});
    await submit(tree);
    expect(onSubmit.mock.calls[0][0].screenshots).toEqual([]);
  });

  it('says so when the picker fails and clears the message on the next try', async () => {
    const pick = jest
      .fn()
      .mockRejectedValueOnce(new Error('camera_unavailable'))
      .mockResolvedValueOnce('file:///gallery.jpg');
    const { tree } = await mount({ pick });
    await press(tree, 'Add screenshot');
    expect(JSON.stringify(tree.toJSON())).toContain(
      'We could not open your photos',
    );
    await press(tree, 'Add screenshot');
    expect(JSON.stringify(tree.toJSON())).not.toContain(
      'We could not open your photos',
    );
    expect(tiles(tree).photos).toBe(1);
  });

  it('shows the DS loading state on SUBMIT while sending', async () => {
    let finish!: () => void;
    const { tree } = await mount({
      onSubmit: () => new Promise<void>(r => (finish = r)),
    });
    await fill(tree);
    await press(tree, 'SUBMIT');
    const button = () =>
      tree.root.findAllByType(Button).find(b => b.props.label === 'SUBMIT')!
        .props;
    expect(button().loading).toBe(true);
    await act(async () => finish());
    await flush();
    expect(JSON.stringify(tree.toJSON())).toContain('Bug Report Submitted!');
  });
});

async function fill(tree: Tree) {
  await press(tree, 'Issue Type');
  await press(tree, 'Crash');
  const field = tree.root.findAll(
    (n: ReactTestInstance) =>
      n.props.accessibilityLabel === 'Description' && !!n.props.onChangeText,
  )[0];
  await act(async () => field.props.onChangeText('It froze'));
}

async function submit(tree: Tree) {
  await fill(tree);
  await press(tree, 'SUBMIT');
}
