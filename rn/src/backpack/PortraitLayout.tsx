import { ComponentRef, useCallback, useRef, useState } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheet, colors, nearestSnap, snapHeights, u } from '@dcl/ui-native';
import type { Snap, SnapConfig } from '@dcl/ui-native';
import { AvatarHole, StageBackground } from './AvatarStage';
import {
  BackButton,
  FilterOverlay,
  HeaderRow,
  LayoutProps,
} from './BackpackChrome';
import { EmoteChip } from './EmoteChip';
import { EmoteSlots } from './EmoteSlots';
import { chipName } from './emoteLogic';
import { SheetContent } from './SheetContent';
import { core } from '../core';
import { Control } from '../core/native';

/** Sheet heights as fractions of the area above the footer (Figma 720x1600 frames). */
/** `peek` is Figma `Sheet` Height=Collapsed: 54 px, the handle alone. */
const WEARABLES_SNAPS: SnapConfig = { peek: u(27), half: 0.531, full: 0.863 };
const EMOTES_SNAPS: SnapConfig = { peek: u(27), half: 0.427, full: 0.863 };
const SLOTS_GAP = u(12);
const ORDER: Snap[] = ['peek', 'half', 'full'];


export function PortraitLayout({
  controller,
  copy,
  subRow,
  footer,
  onBack,
  tools = true,
}: LayoutProps) {
  const insets = useSafeAreaInsets();
  const [area, setArea] = useState(0);
  const areaRef = useRef<ComponentRef<typeof View>>(null);
  const areaTop = useRef(0);
  const { state, dispatch, catalog } = controller;
  // The window is as tall as the tallest the sheet ever leaves it, and the engine cuts and reframes
  // it from the drawer's own position: a window that resized with the sheet would have to travel
  // back through the layout and the native measure before the avatar moved.
  const [rest, setRest] = useState(state.sheet);
  const emotes = state.mode === 'emotes';
  const config = emotes ? EMOTES_SNAPS : WEARABLES_SNAPS;
  const heights = snapHeights(area, config);
  const covered = rest === 'full';
  const top = Math.max(insets.top + u(4), u(43));

  // The avatar window is above every RN view: the engine cuts it at the sheet's top edge, so the
  // sheet covers the avatar while it moves, instead of the avatar showing over the sheet.
  // One callback per drawer frame: it both cuts the window at the sheet's edge and picks the snap
  // the window is sized for.
  const follow = useCallback(
    (visible: number) => {
      if (!area) {
        return;
      }
      // No fling: the window follows where the sheet is, not where a flick would take it.
      setRest(nearestSnap(visible, 0, heights));
      try {
        core().control(
          new Control.PreviewClip({
            bottom: Math.round(
              (areaTop.current + area - visible) * PixelRatio.get(),
            ),
          }),
        );
      } catch {
        // The window is not open (yet): there is nothing to cut.
      }
    },
    [area, heights],
  );

  return (
    <View style={styles.root}>
      <View
        ref={areaRef}
        style={styles.area}
        onLayout={event => {
          setArea(event.nativeEvent.layout.height);
          areaRef.current?.measureInWindow((_x, y) => {
            areaTop.current = y;
          });
        }}
      >
        <StageBackground bottom={heights.peek} />
        <View style={[styles.header, { paddingTop: top }]}>
          {onBack ? (
            // The same arrow, size and place as the avatar screen it follows: the box is 1 dp
            // larger on each side than the 30 dp arrow.
            <BackButton
              onPress={onBack}
              size={30}
              style={{ left: u(23), top: top - u(1) }}
            />
          ) : null}
          {tools ? <HeaderRow controller={controller} /> : null}
        </View>
        {covered ? (
          <View style={styles.hole} />
        ) : (
          <AvatarHole
            style={[styles.hole, { marginBottom: config.peek }]}
            loading={controller.dressing}
            // A vertical swipe on the avatar moves the drawer, one snap, as it does in the profile:
            // the window is above every RN view, so the gesture has to come from the native side.
            // Sideways stays with the engine, which rotates the avatar.
            onSwipe={direction => {
              const next =
                ORDER[ORDER.indexOf(state.sheet) + (direction > 0 ? 1 : -1)];
              if (next) {
                dispatch({ type: 'sheet', sheet: next });
              }
            }}
          />
        )}
        {emotes && catalog.status === 'ready' && !covered && (
          <View
            pointerEvents="box-none"
            style={[styles.slots, { bottom: heights[state.sheet] + SLOTS_GAP }]}
          >
            <EmoteChip
              name={chipName(
                catalog.emotes,
                controller.emoteSlots,
                state.emoteSlot,
                state.pendingEmote,
              )}
              equipped={state.equippedToast}
            />
            <EmoteSlots
              slots={controller.emoteSlots}
              emotes={catalog.emotes}
              selected={state.emoteSlot}
              flash={state.equippedToast}
              onSelect={slot => dispatch({ type: 'emoteSlot', slot })}
            />
          </View>
        )}
        <BottomSheet
          snap={state.sheet}
          onSnapChange={sheet => dispatch({ type: 'sheet', sheet })}
          containerHeight={area || undefined}
          config={config}
          dragFromBody={false}
          onVisibleChange={follow}
        >
          <SheetContent
            controller={controller}
            copy={copy}
            subRow={subRow}
            bottomInset={heights.full - heights[state.sheet]}
            entry={!tools}
          />
        </BottomSheet>
        {tools ? (
          <FilterOverlay
            controller={controller}
            position={{ top: top + u(36), right: u(24) }}
          />
        ) : null}
      </View>
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, backgroundColor: colors.purple500 },
  /** Clipped so the sheet stops at the nav bar instead of running under it. */
  area: { flex: 1, overflow: 'hidden' },
  header: { paddingLeft: u(80), paddingRight: u(24) },
  hole: { flex: 1 },
  slots: { position: 'absolute', left: 0, right: 0 },
});
