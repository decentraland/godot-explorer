import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { NativeModules } from 'react-native';
import { ImageCacheRow } from '../src/settings/ImageCacheRow';

const MB = 1024 * 1024;

async function mount() {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<ImageCacheRow />);
  });
  return tree;
}

describe('ImageCacheRow', () => {
  afterEach(() => {
    delete NativeModules.DclImageCache;
  });

  it('is not shown without the Android reader', async () => {
    const tree = await mount();
    expect(tree.toJSON()).toBeNull();
    act(() => tree.unmount());
  });

  it('shows how full the memory and disk caches are against their caps', async () => {
    NativeModules.DclImageCache = {
      stats: jest.fn(async () => ({
        diskBytes: 34 * MB,
        diskCapBytes: 100 * MB,
        memoryBytes: 12.5 * MB,
        memoryCapBytes: 48 * MB,
        memoryImages: 54,
      })),
    };
    const tree = await mount();
    expect(JSON.stringify(tree.toJSON())).toContain(
      '12.5 of 48.0 MB in memory (54 images) · 34.0 of 100.0 MB on disk',
    );
    act(() => tree.unmount());
  });

  it('never shows a negative size', async () => {
    NativeModules.DclImageCache = {
      stats: jest.fn(async () => ({
        diskBytes: -1,
        diskCapBytes: 100 * MB,
        memoryBytes: 12.5 * MB,
        memoryCapBytes: 48 * MB,
        memoryImages: 54,
      })),
    };
    const tree = await mount();
    expect(JSON.stringify(tree.toJSON())).toContain('0.0 of 100.0 MB on disk');
    act(() => tree.unmount());
  });
});
