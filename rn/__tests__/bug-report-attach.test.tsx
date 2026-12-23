import { act, create, ReactTestInstance } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Button, ScreenshotCard } from '@dcl/ui-native';
import { BugReportModal } from '../src/menu/BugReportModal';
import { addScreenshot, emptyForm } from '../src/menu/bugReport';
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
  const gallery = () => jest.fn().mockResolvedValue('file:///gallery.jpg');

  it('shows exactly one + tile and no capture outside a world', async () => {
    const { tree } = await mount({});
    expect(tiles(tree)).toEqual({ photos: 0, adds: 1 });
  });

  it('opens with the world capture as the first tile, then one +', async () => {
    const { tree } = await mount({ capture: async () => 'file:///world.jpg' });
    expect(tiles(tree)).toEqual({ photos: 1, adds: 1 });
    expect(tree.root.findAllByType(ScreenshotCard)[0].props.image).toEqual({
      uri: 'file:///world.jpg',
    });
  });

  it('keeps one + while there is room: 0, 1 and 2 images', async () => {
    const { tree } = await mount({ pick: gallery() });
    expect(tiles(tree)).toEqual({ photos: 0, adds: 1 });
    await press(tree, 'Add screenshot');
    expect(tiles(tree)).toEqual({ photos: 1, adds: 1 });
    await press(tree, 'Add screenshot');
    expect(tiles(tree)).toEqual({ photos: 2, adds: 1 });
  });

  it('takes up to 3 outside a world and the + goes with the third', async () => {
    const pick = gallery();
    const { tree, onSubmit } = await mount({ pick });
    for (let i = 0; i < 3; i++) {
      await press(tree, 'Add screenshot');
    }
    expect(tiles(tree)).toEqual({ photos: 3, adds: 0 });
    expect(pressables(tree, 'Add screenshot')).toHaveLength(0);
    expect(pick).toHaveBeenCalledTimes(3);
    await submit(tree);
    expect(onSubmit.mock.calls[0][0].screenshots).toHaveLength(3);
  });

  it('in a world the capture plus two picks make 3, and no fourth is possible', async () => {
    const pick = gallery();
    const { tree, onSubmit } = await mount({
      capture: async () => 'file:///world.jpg',
      pick,
    });
    await press(tree, 'Add screenshot');
    await press(tree, 'Add screenshot');
    expect(tiles(tree)).toEqual({ photos: 3, adds: 0 });
    expect(pick).toHaveBeenCalledTimes(2);
    await submit(tree);
    expect(onSubmit.mock.calls[0][0].screenshots).toEqual([
      'file:///world.jpg',
      'file:///gallery.jpg',
      'file:///gallery.jpg',
    ]);
  });

  it('a fourth image never joins the form', () => {
    const full = ['a', 'b', 'c'].reduce(addScreenshot, emptyForm);
    expect(addScreenshot(full, 'd').screenshots).toEqual(['a', 'b', 'c']);
  });

  it('deleting one brings the + back', async () => {
    const { tree } = await mount({ pick: gallery() });
    for (let i = 0; i < 3; i++) {
      await press(tree, 'Add screenshot');
    }
    await press(tree, 'Remove screenshot', 1);
    expect(tiles(tree)).toEqual({ photos: 2, adds: 1 });
  });

  it('+ calls the picker and the picked image becomes a tile', async () => {
    const pick = gallery();
    const { tree } = await mount({ pick });
    await press(tree, 'Add screenshot');
    expect(pick).toHaveBeenCalledTimes(1);
    expect(tiles(tree)).toEqual({ photos: 1, adds: 1 });
  });

  it('a cancelled picker leaves the tiles as they were', async () => {
    const { tree } = await mount({ pick: async () => null });
    await press(tree, 'Add screenshot');
    expect(tiles(tree)).toEqual({ photos: 0, adds: 1 });
  });

  it('two quick presses on + open the picker once', async () => {
    let finish!: (uri: string) => void;
    const pick = jest.fn(
      () => new Promise<string | null>(resolve => (finish = resolve)),
    );
    const { tree } = await mount({ pick });
    const [plus] = pressables(tree, 'Add screenshot');
    await act(async () => {
      plus.props.onPress();
      plus.props.onPress();
    });
    expect(pick).toHaveBeenCalledTimes(1);
    await act(async () => finish('file:///gallery.jpg'));
    expect(tiles(tree).photos).toBe(1);
    await press(tree, 'Add screenshot');
    expect(pick).toHaveBeenCalledTimes(2);
  });

  it('a cancelled pick releases the guard', async () => {
    const pick = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('file:///gallery.jpg');
    const { tree } = await mount({ pick });
    await press(tree, 'Add screenshot');
    await press(tree, 'Add screenshot');
    expect(pick).toHaveBeenCalledTimes(2);
    expect(tiles(tree).photos).toBe(1);
  });

  it('a failed pick releases the guard and shows the alert', async () => {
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
    expect(pick).toHaveBeenCalledTimes(2);
    expect(tiles(tree).photos).toBe(1);
  });

  it('deletes the automatic capture and replaces it with a picked image', async () => {
    const { tree, onSubmit } = await mount({
      capture: async () => 'file:///world.jpg',
      pick: gallery(),
    });
    await press(tree, 'Remove screenshot');
    expect(tiles(tree)).toEqual({ photos: 0, adds: 1 });
    await press(tree, 'Add screenshot');
    expect(tiles(tree)).toEqual({ photos: 1, adds: 1 });
    await submit(tree);
    expect(onSubmit.mock.calls[0][0].screenshots).toEqual([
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
