import {
  ReactElement,
  ReactNode,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Image,
  ImageErrorEvent,
  ImageResizeMode,
  ImageStyle,
  StyleProp,
  StyleSheet,
} from 'react-native';

export type RemoteImageStatus = 'loading' | 'loaded' | 'failed';

/** Waits before asking again for an image that failed; it shows as failed after the last one. */
const RETRY_MS = [1000, 3000];
/** While a failed image is on screen, it is asked for again this often (a dropped connection). */
const RECHECK_MS = 30_000;

type Snapshot = { status: RemoteImageStatus; attempt: number };

type Entry = {
  snap: Snapshot;
  failures: number;
  timer?: ReturnType<typeof setTimeout>;
  listeners: Set<() => void>;
};

const LOADING: Snapshot = { status: 'loading', attempt: 0 };
const NONE: Snapshot = { status: 'failed', attempt: 0 };

// One status per URL while a view shows it, so every rail shows the same outcome.
const entries = new Map<string, Entry>();

function update(entry: Entry, snap: Snapshot) {
  entry.snap = snap;
  entry.listeners.forEach(listener => listener());
}

function watch(uri: string, listener: () => void) {
  let entry = entries.get(uri);
  if (!entry) {
    entry = { snap: LOADING, failures: 0, listeners: new Set() };
    entries.set(uri, entry);
  }
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
    if (entry.listeners.size === 0) {
      clearTimeout(entry.timer);
      entries.delete(uri);
    }
  };
}

function loaded(uri: string) {
  const entry = entries.get(uri);
  if (!entry || entry.snap.status === 'loaded') {
    return;
  }
  clearTimeout(entry.timer);
  entry.timer = undefined;
  entry.failures = 0;
  update(entry, { status: 'loaded', attempt: entry.snap.attempt });
}

/** Every view of `uri` reports its error; only the first one for an attempt counts. */
function failed(uri: string, attempt: number, permanent: boolean) {
  const entry = entries.get(uri);
  if (
    !entry ||
    entry.snap.status === 'loaded' ||
    entry.snap.attempt !== attempt ||
    entry.timer
  ) {
    return;
  }
  if (permanent) {
    if (entry.snap.status !== 'failed') {
      update(entry, { status: 'failed', attempt });
    }
    return;
  }
  entry.failures += 1;
  const wait = RETRY_MS[entry.failures - 1];
  if (wait === undefined && entry.snap.status !== 'failed') {
    update(entry, { status: 'failed', attempt });
  }
  entry.timer = setTimeout(() => {
    entry.timer = undefined;
    update(entry, { status: entry.snap.status, attempt: attempt + 1 });
  }, wait ?? RECHECK_MS);
}

/** A 4xx other than a timeout or rate limit will not change on a retry. iOS reports the status
 * as `responseCode`; Android only inside Fresco's message (`Response{… code=404 …}`). */
function isPermanent(event?: { error?: unknown; responseCode?: number }) {
  const code =
    event?.responseCode ||
    Number(/\bcode=(\d{3})\b/.exec(String(event?.error ?? ''))?.[1] ?? 0);
  return code >= 400 && code < 500 && code !== 408 && code !== 429;
}

const noop = () => {};

function useEntry(uri?: string): Snapshot {
  const subscribe = useCallback(
    (listener: () => void) => (uri ? watch(uri, listener) : noop),
    [uri],
  );
  return useSyncExternalStore(subscribe, () =>
    uri ? entries.get(uri)?.snap ?? LOADING : NONE,
  );
}

type View = {
  uri?: string;
  retries: number;
  /** The image key whose load failed in this view. */
  errored?: string;
  gaveUp: boolean;
  drawn: boolean;
};

const fresh = (uri?: string): View => ({
  uri,
  retries: 0,
  gaveUp: false,
  drawn: false,
});

/** The UI's network image policy: decoded at the view's size, no fade, retried before it shows
 * as failed, and one outcome per URL across every view that shows it. `fallbackUri` (the
 * original of a resized picture) is used once `uri` has failed. Returns the image element to
 * place (hidden until it has drawn) and this view's status, for skeletons and failure art. */
export function useRemoteImage({
  uri,
  fallbackUri,
  style,
  resizeMode = 'cover',
  blurRadius,
}: {
  uri?: string;
  fallbackUri?: string;
  style?: StyleProp<ImageStyle>;
  resizeMode?: ImageResizeMode;
  blurRadius?: number;
}): { status: RemoteImageStatus; image: ReactElement | null } {
  const primary = useEntry(uri || undefined);
  const onFallback = primary.status === 'failed' && !!fallbackUri;
  const second = useEntry(onFallback ? fallbackUri : undefined);
  const current = onFallback ? fallbackUri : uri || undefined;
  const entry = onFallback ? second : primary;
  const [state, setState] = useState<View>(fresh);
  const view = state.uri === current ? state : fresh(current);
  const patch = useCallback(
    (change: Partial<View>) =>
      setState(s => ({
        ...(s.uri === current ? s : fresh(current)),
        ...change,
      })),
    [current],
  );
  const key = `${entry.attempt}.${view.retries}`;
  const retryHere = entry.status === 'loaded' && view.errored === key;
  // The URL drew in another view, or did before this one failed: ask again here, then give up.
  useEffect(() => {
    if (!retryHere) {
      return undefined;
    }
    const wait = RETRY_MS[view.retries];
    if (wait === undefined) {
      patch({ gaveUp: true });
    }
    const timer = setTimeout(
      () => patch({ retries: view.retries + 1, gaveUp: false }),
      wait ?? RECHECK_MS,
    );
    return () => clearTimeout(timer);
  }, [retryHere, view.retries, patch]);
  const status: RemoteImageStatus = view.drawn
    ? 'loaded'
    : !current || entry.status === 'failed' || view.gaveUp
    ? 'failed'
    : 'loading';
  if (!current) {
    return { status, image: null };
  }
  return {
    status,
    image: (
      <Image
        // A new native view per attempt: the image loader requests the URL again.
        key={key}
        source={{ uri: current }}
        style={[style, !view.drawn && styles.hidden]}
        resizeMode={resizeMode}
        blurRadius={blurRadius}
        // Android decodes at the view's size (iOS always does); without it a 1920 px original
        // is decoded and uploaded to the GPU whole.
        resizeMethod="resize"
        fadeDuration={0}
        onLoad={() => {
          loaded(current);
          patch({ drawn: true });
        }}
        onError={(event?: ImageErrorEvent) => {
          patch({ errored: key });
          failed(current, entry.attempt, isPermanent(event?.nativeEvent));
        }}
      />
    ),
  };
}

/** `useRemoteImage` for a picture with nothing to draw around it: `placeholder` covers it while
 * it loads and `failure` replaces it when it fails, both laid out by the caller. */
export function RemoteImage({
  placeholder,
  failure,
  ...props
}: Parameters<typeof useRemoteImage>[0] & {
  placeholder?: ReactNode;
  failure?: ReactNode;
}) {
  const { status, image } = useRemoteImage(props);
  return (
    <>
      {image}
      {status === 'loading' && placeholder}
      {status === 'failed' && failure}
    </>
  );
}

const styles = StyleSheet.create({
  hidden: { opacity: 0 },
});
