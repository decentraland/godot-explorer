import { ReactElement } from 'react';
import {
  act,
  create,
  ReactTestInstance,
  ReactTestRenderer,
} from 'react-test-renderer';
import { Image, StyleSheet, Text, View } from 'react-native';
import { RemoteImage } from '@dcl/ui-native';

function render(element: ReactElement) {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(element);
  });
  return tree;
}

const Picture = ({
  uri,
  fallbackUri,
}: {
  uri: string;
  fallbackUri?: string;
}) => (
  <RemoteImage
    uri={uri}
    fallbackUri={fallbackUri}
    placeholder={<Text>loading</Text>}
    failure={<Text>not found</Text>}
  />
);

const images = (tree: ReactTestRenderer) => tree.root.findAllByType(Image);
const shown = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON());
const hidden = (image: ReactTestInstance) =>
  StyleSheet.flatten(image.props.style).opacity === 0;
const offline = { nativeEvent: { error: 'Unable to resolve host' } };
const fail = (tree: ReactTestRenderer, n = 0, event: object = offline) =>
  act(() => images(tree)[n].props.onError(event));
const load = (tree: ReactTestRenderer, n = 0) =>
  act(() => images(tree)[n].props.onLoad());

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('RemoteImage', () => {
  it('decodes at the view size with no fade, hidden under the placeholder until it draws', () => {
    const tree = render(<Picture uri="https://a/decode.png" />);
    const [image] = images(tree);
    expect(image.props.resizeMethod).toBe('resize');
    expect(image.props.fadeDuration).toBe(0);
    expect(hidden(image)).toBe(true);
    expect(shown(tree)).toContain('loading');
    load(tree);
    expect(hidden(images(tree)[0])).toBe(false);
    expect(shown(tree)).not.toContain('loading');
    act(() => tree.unmount());
  });

  it('asks again after 1 s and 3 s before it shows as failed', () => {
    const tree = render(<Picture uri="https://a/flaky.png" />);
    const first = images(tree)[0];
    fail(tree);
    expect(shown(tree)).toContain('loading');
    act(() => jest.advanceTimersByTime(1000));
    // A new native image view: the image loader requests the URL again.
    expect(images(tree)[0]).not.toBe(first);
    fail(tree);
    act(() => jest.advanceTimersByTime(2999));
    expect(shown(tree)).toContain('loading');
    act(() => jest.advanceTimersByTime(1));
    fail(tree);
    expect(shown(tree)).toContain('not found');
    act(() => tree.unmount());
  });

  it('shows a 404 as failed at once (iOS responseCode or Fresco message)', () => {
    const ios = render(<Picture uri="https://a/gone-ios.png" />);
    fail(ios, 0, { nativeEvent: { error: 'Failed', responseCode: 404 } });
    expect(shown(ios)).toContain('not found');
    const android = render(<Picture uri="https://a/gone-android.png" />);
    fail(android, 0, {
      nativeEvent: {
        error: 'Unexpected HTTP code Response{protocol=h2, code=404, message=}',
      },
    });
    expect(shown(android)).toContain('not found');
    const busy = render(<Picture uri="https://a/busy.png" />);
    fail(busy, 0, { nativeEvent: { error: 'Failed', responseCode: 429 } });
    expect(shown(busy)).toContain('loading');
    act(() => [ios, android, busy].forEach(t => t.unmount()));
  });

  it('never fails in one rail while the same URL draws in another', () => {
    const tree = render(
      <View>
        <Picture uri="https://a/plaza.png" />
        <Picture uri="https://a/plaza.png" />
      </View>,
    );
    fail(tree, 0);
    load(tree, 1);
    act(() => jest.advanceTimersByTime(1000));
    load(tree, 0);
    expect(shown(tree)).not.toContain('not found');
    expect(shown(tree)).not.toContain('loading');
    // A view that fails after the URL drew elsewhere asks again too.
    const late = render(<Picture uri="https://a/plaza.png" />);
    fail(late);
    expect(shown(late)).toContain('loading');
    act(() => jest.advanceTimersByTime(1000));
    load(late);
    expect(shown(late)).not.toContain('loading');
    act(() => [tree, late].forEach(t => t.unmount()));
  });

  it('retries once per URL, for every view that shows it', () => {
    const tree = render(
      <View>
        <Picture uri="https://a/shared.png" />
        <Picture uri="https://a/shared.png" />
      </View>,
    );
    fail(tree, 0);
    fail(tree, 1);
    act(() => jest.advanceTimersByTime(1000));
    fail(tree, 0);
    fail(tree, 1);
    act(() => jest.advanceTimersByTime(3000));
    fail(tree, 1);
    fail(tree, 0);
    expect(shown(tree).match(/not found/g)).toHaveLength(2);
    act(() => tree.unmount());
  });

  it('asks again every 30 s while a failed image is on screen, and shows it once it loads', () => {
    const tree = render(<Picture uri="https://a/offline.png" />);
    fail(tree, 0, { nativeEvent: { error: 'Failed', responseCode: 503 } });
    act(() => jest.advanceTimersByTime(1000));
    fail(tree);
    act(() => jest.advanceTimersByTime(3000));
    fail(tree);
    expect(shown(tree)).toContain('not found');
    const failed = images(tree)[0];
    act(() => jest.advanceTimersByTime(30_000));
    expect(images(tree)[0]).not.toBe(failed);
    load(tree);
    expect(shown(tree)).not.toContain('not found');
    act(() => tree.unmount());
  });

  it('asks again from a view that gave up while the URL is drawing elsewhere', () => {
    const tree = render(
      <View>
        <Picture uri="https://a/gaveup.png" />
        <Picture uri="https://a/gaveup.png" />
      </View>,
    );
    load(tree, 0);
    fail(tree, 1);
    act(() => jest.advanceTimersByTime(1000));
    fail(tree, 1);
    act(() => jest.advanceTimersByTime(3000));
    fail(tree, 1);
    expect(shown(tree)).toContain('not found');
    const gaveUp = images(tree)[1];
    act(() => jest.advanceTimersByTime(30_000));
    expect(images(tree)[1]).not.toBe(gaveUp);
    expect(shown(tree)).toContain('not found');
    expect(shown(tree)).not.toContain('loading');
    fail(tree, 1);
    expect(shown(tree)).toContain('not found');
    expect(shown(tree)).not.toContain('loading');
    act(() => jest.advanceTimersByTime(30_000));
    expect(shown(tree)).not.toContain('loading');
    load(tree, 1);
    expect(shown(tree)).not.toContain('not found');
    act(() => tree.unmount());
  });

  it('forgets a URL once no view shows it', () => {
    const tree = render(<Picture uri="https://a/forget.png" />);
    fail(tree, 0, { nativeEvent: { error: 'Failed', responseCode: 404 } });
    expect(shown(tree)).toContain('not found');
    act(() => tree.unmount());
    const again = render(<Picture uri="https://a/forget.png" />);
    expect(shown(again)).toContain('loading');
    act(() => again.unmount());
  });

  it('shows the fallback once the image has failed', () => {
    const tree = render(
      <Picture
        uri="https://thumbs/a.webp"
        fallbackUri="https://a/original.png"
      />,
    );
    fail(tree, 0, { nativeEvent: { error: 'Failed', responseCode: 404 } });
    expect(images(tree)[0].props.source).toEqual({
      uri: 'https://a/original.png',
    });
    expect(shown(tree)).toContain('loading');
    load(tree);
    expect(shown(tree)).not.toContain('not found');
    act(() => tree.unmount());
  });

  it('is failed with no URL and draws nothing', () => {
    const tree = render(<Picture uri="" />);
    expect(images(tree)).toHaveLength(0);
    expect(shown(tree)).toContain('not found');
  });
});
