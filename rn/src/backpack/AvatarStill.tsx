import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  LayoutChangeEvent,
  StyleSheet,
  View,
} from 'react-native';
import { Spinner } from '@dcl/ui-native';
import { onCoreEvents } from '../core/events';
import type { AvatarStill as Still } from '../core/native';
import { setLiveAvatarPreview } from './stillPreview';

/** A still that never comes (a failed capture) stops the spinner after this long; when not even
 * the first one came, the Backpack falls back to the live view. */
const STILL_WAIT_MS = 8000;
/** The image is the full body at 1:2 (engine `FULL_BODY_SIZE`). */
const ASPECT = 0.5;
/** FACE: the head spans this much of the visible window's height, its centre this far down. */
const FACE_HEAD_HEIGHT = 0.4;
const FACE_HEAD_CENTRE = 0.42;
const ZOOM_MS = 250;

type Head = { x: number; y: number; width: number; height: number };

/** Where the image goes in a window `width` wide with `height` of it visible: the whole body
 * fitted (`zoom` 0) or the head framed (`zoom` 1). In the window's points. */
export function stillFraming(
  width: number,
  height: number,
  head: Head,
  zoom: number,
) {
  const fit = Math.min(height, width / ASPECT);
  const face = (FACE_HEAD_HEIGHT * height) / Math.max(head.height, 0.01);
  const imageHeight = fit + (face - fit) * zoom;
  const centreX = 0.5 + (head.x + head.width / 2 - 0.5) * zoom;
  const faceTop = FACE_HEAD_CENTRE * height - (head.y + head.height / 2) * face;
  return {
    width: imageHeight * ASPECT,
    height: imageHeight,
    left: width / 2 - centreX * imageHeight * ASPECT,
    top: faceTop * zoom,
  };
}

/**
 * The latest full-body image of the avatar, framed here: fitted into the part of the window the
 * sheet leaves visible (`coverTop`, the sheet's top in the window's parent, followed frame by frame),
 * or zoomed on the head for FACE. A spinner shows from an edit until the image that has it.
 */
export function AvatarStill({
  zoom,
  coverTop,
  top = 0,
}: {
  zoom: boolean;
  coverTop?: Animated.Value;
  /** The window's top in the same parent `coverTop` is measured in. */
  top?: number;
}) {
  const [still, setStill] = useState<Still | null>(null);
  const [waiting, setWaiting] = useState(true);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const zoomed = useRef(new Animated.Value(zoom ? 1 : 0)).current;
  const [zoomNow, setZoomNow] = useState(zoom ? 1 : 0);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let shown = false;
    const wait = () => {
      setWaiting(true);
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        setWaiting(false);
        if (!shown) {
          setLiveAvatarPreview(true);
        }
      }, STILL_WAIT_MS);
    };
    wait();
    const off = onCoreEvents({
      avatarStill: next => {
        if (timer) {
          clearTimeout(timer);
        }
        shown = true;
        setStill(next);
        setWaiting(false);
      },
      avatarChanged: wait,
    });
    return () => {
      off();
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, []);

  useEffect(() => {
    const id = zoomed.addListener(({ value }) => setZoomNow(value));
    Animated.timing(zoomed, {
      toValue: zoom ? 1 : 0,
      duration: ZOOM_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start();
    return () => zoomed.removeListener(id);
  }, [zoom, zoomed]);

  const [visible, setVisible] = useState(Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (!coverTop) {
      return;
    }
    const id = coverTop.addListener(({ value }) => setVisible(value - top));
    return () => coverTop.removeListener(id);
  }, [coverTop, top]);

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setFrame({ width, height });
  };
  const height = Math.max(0, Math.min(frame.height, visible));
  const head = still
    ? {
        x: still.headX,
        y: still.headY,
        width: still.headWidth,
        height: still.headHeight,
      }
    : null;
  const place =
    head && frame.width > 0
      ? stillFraming(frame.width, height, head, zoomNow)
      : null;

  return (
    <View style={StyleSheet.absoluteFill} onLayout={onLayout}>
      <View style={[styles.visible, { height }]}>
        {still && place ? (
          <Image
            testID="avatar-still"
            source={{ uri: `file://${still.path}` }}
            style={[styles.image, place]}
            fadeDuration={0}
          />
        ) : null}
      </View>
      {waiting ? (
        <View style={[styles.waiting, { height: height || undefined }]}>
          <Spinner size={still ? 40 : 75} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  visible: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  image: { position: 'absolute' },
  waiting: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
