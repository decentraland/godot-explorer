import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheet,
  colors,
  Icon,
  SheetFooter,
  Snap,
  u,
  space,
  useSheetDrag,
  useSheetPull,
} from '@dcl/ui-native';
import { t } from '../i18n';

export type SheetSnap = 'collapsed' | 'expanded';

// How far ahead a release's speed carries the scroll it started at the top (dp/ms × ms).
const GLIDE_MS = 250;

/** A part of the sheet that drags it by a vertical move; taps still reach its buttons. */
function Dragging({
  style,
  children,
}: {
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const drag = useSheetDrag();
  return (
    <View style={style} {...drag}>
      {children}
    </View>
  );
}

/**
 * The sheet's content. Collapsed, a vertical move anywhere on it drags the sheet. Expanded, it
 * scrolls; at the top of its scroll the gesture is the sheet's, so a pull down moves the sheet and a
 * push up scrolls. There the native scroll is off: on, it would take the pull before the sheet sees it.
 */
function Content({
  expanded,
  footerHeight,
  children,
}: {
  expanded: boolean;
  footerHeight: number;
  children: ReactNode;
}) {
  const pull = useSheetPull();
  const scroll = useRef<ScrollView>(null);
  const [atTop, setAtTop] = useState(true);
  const live = useRef({
    expanded,
    atTop,
    gesture: false,
    content: 0,
    viewport: 0,
    y: 0,
  });
  live.current.expanded = expanded;

  const toTop = (top: boolean) => {
    live.current.atTop = top;
    setAtTop(top);
  };

  useEffect(() => {
    if (!expanded) {
      scroll.current?.scrollTo({ y: 0, animated: false });
      live.current.y = 0;
      live.current.atTop = true;
      setAtTop(true);
    }
  }, [expanded]);

  const responder = useMemo(() => {
    const scrollTo = (y: number, animated: boolean) => {
      const { content, viewport } = live.current;
      const next = Math.min(Math.max(0, y), Math.max(0, content - viewport));
      if (next !== live.current.y) {
        live.current.y = next;
        scroll.current?.scrollTo({ y: next, animated });
      }
    };
    // The native scroll comes back only once the finger is up: on mid-gesture, it could take the
    // rest of the swipe from the sheet.
    const lift = () => {
      live.current.gesture = false;
      if (live.current.expanded && live.current.y > 0) {
        live.current.atTop = false;
        setAtTop(false);
      }
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) =>
        pull !== null &&
        (!live.current.expanded || live.current.atTop) &&
        Math.abs(g.dy) > 4 &&
        Math.abs(g.dy) > Math.abs(g.dx),
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        live.current.gesture = true;
        pull?.begin();
      },
      onPanResponderMove: (_, g) => {
        pull?.move(g.dy);
        if (live.current.expanded) {
          scrollTo(-g.dy, false);
        }
      },
      onPanResponderRelease: (_, g) => {
        pull?.end(g.vy, g.dy);
        if (live.current.expanded && g.dy < 0) {
          scrollTo(-g.dy - g.vy * GLIDE_MS, true);
        }
        lift();
      },
      onPanResponderTerminate: (_, g) => {
        pull?.end(0, g.dy);
        lift();
      },
    });
  }, [pull]);

  // Only at rest at the top: turning the native scroll off under a finger, or mid-bounce (iOS
  // past the top), would strand it.
  const settled = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (Math.abs(e.nativeEvent.contentOffset.y) < 0.5 && !live.current.atTop) {
      toTop(true);
    }
  };

  return (
    <View style={styles.scroll} {...responder.panHandlers}>
      <ScrollView
        ref={scroll}
        scrollEnabled={expanded && !atTop}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: footerHeight + space['30'] },
        ]}
        onLayout={e => {
          live.current.viewport = e.nativeEvent.layout.height;
        }}
        onContentSizeChange={(_, height) => {
          live.current.content = height;
        }}
        onScroll={e => {
          const { y } = e.nativeEvent.contentOffset;
          live.current.y = y;
          if (y > 0 && live.current.atTop && !live.current.gesture) {
            toTop(false);
          }
        }}
        onScrollEndDrag={settled}
        onMomentumScrollEnd={settled}
      >
        {children}
      </ScrollView>
    </View>
  );
}

/**
 * Two-snap sheet over a dimmed backdrop: it slides up to collapsed, which shows `fraction` of the
 * screen; expanded fills it and gains the close X. A drag anywhere on it moves it (on expanded
 * content, from the top of its scroll); dragging below collapsed, the backdrop and Android back all
 * close it. `footer` (the action buttons) stays at the screen's bottom.
 */
export function SheetShell({
  fraction,
  initial = 'collapsed',
  expandable = true,
  onClose,
  children,
  footer,
  onSnapChange,
}: {
  fraction: number;
  initial?: SheetSnap;
  expandable?: boolean;
  onClose: () => void;
  children: (snap: SheetSnap) => ReactNode;
  footer: ReactNode;
  onSnapChange?: (snap: SheetSnap) => void;
}) {
  const insets = useSafeAreaInsets();
  const [snap, setSnap] = useState<SheetSnap>(initial);
  const [footerHeight, setFooterHeight] = useState(0);
  const expanded = snap === 'expanded';

  const change = (next: Snap) => {
    if (next === 'peek') {
      onClose();
      return;
    }
    const target: SheetSnap =
      next === 'full' && expandable ? 'expanded' : 'collapsed';
    setSnap(target);
    onSnapChange?.(target);
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      {expanded ? null : (
        <Pressable
          accessibilityLabel={t('DISCOVER_CLOSE')}
          style={styles.scrim}
          onPress={onClose}
        />
      )}
      <BottomSheet
        snap={expanded ? 'full' : 'half'}
        onSnapChange={change}
        hideHandleWhenFull
        enter
        config={{ peek: 0, half: fraction, full: expandable ? 1 : fraction }}
        footer={
          <View onLayout={e => setFooterHeight(e.nativeEvent.layout.height)}>
            <Dragging>
              <SheetFooter bottomInset={insets.bottom}>{footer}</SheetFooter>
            </Dragging>
          </View>
        }
      >
        {expanded ? (
          <Dragging style={styles.header}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('DISCOVER_CLOSE')}
              hitSlop={12}
              onPress={onClose}
              style={styles.close}
            >
              <Icon name="close" size={30} strokeWidth={2.2} />
            </Pressable>
          </Dragging>
        ) : null}
        <Content expanded={expanded} footerHeight={footerHeight}>
          {children(snap)}
        </Content>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: colors.black40 },

  // Expanded: the X keeps its own band and the content scrolls below it, never under it.
  header: { height: u(76) },
  close: { position: 'absolute', top: u(15), left: u(24) },
  scroll: { flex: 1 },
  content: { paddingHorizontal: space['2xl'] },
});

/** What sits under a sheet: Figma blurs it behind the 40% scrim (Android 12+ only; elsewhere it is just dimmed). */
export const behindSheet = { filter: [{ blur: 3 }] } as const;

/** The routes that open as a sheet over whatever is below. */
export const SHEET_ROUTES = ['placeDetail', 'eventDetail', 'friendDetail'];
