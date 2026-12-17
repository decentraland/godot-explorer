import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PixelRatio,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheet,
  color,
  control,
  snapHeights,
  space,
  u,
} from '@dcl/ui-native';
import type { Snap, SnapConfig } from '@dcl/ui-native';
import { core } from '../core';
import { CameraFocus, Control } from '../core/native';
import { useStillAvatarPreview } from './stillPreview';
import { AvatarHole, BackpackStage, StageBackground } from './AvatarStage';
import {
  BackButton,
  FilterOverlay,
  HeaderRow,
  LayoutProps,
} from './BackpackChrome';
import { EmoteChip } from './EmoteChip';
import { EmoteSlots } from './EmoteSlots';
import { chipEmote } from './emoteLogic';
import { cameraFocusFor, framesAboveDrawer } from './taxonomy';
import { SheetContent } from './SheetContent';

/** Sheet heights as fractions of the area above the footer (Figma 720x1600 frames). */
/** `peek` is Figma `Sheet` Height=Collapsed: 54 px, the handle alone. */
const WEARABLES_SNAPS: SnapConfig = { peek: u(27), half: 0.531, full: 0.863 };
const EMOTES_SNAPS: SnapConfig = { peek: u(27), half: 0.427, full: 0.863 };
/** Figma `Avatar Background`, which starts above the screen: it grows with the avatar when the sheet
 * is collapsed. */
const SPOTLIGHT = { top: -u(180.5), scale: 1 };
const SPOTLIGHT_PEEK = { top: -u(442.5), scale: 2927 / 1372 };
/** Figma `Emote Wheel`: 16 px above the sheet, half of it the row's own ring padding. */
const SLOTS_GAP = space.xs;
const ORDER: Snap[] = ['peek', 'half', 'full'];

export function PortraitLayout({
  controller,
  copy,
  subRow,
  credits,
  footer,
  onBack,
  tools = true,
}: LayoutProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [area, setArea] = useState(0);
  const still = useStillAvatarPreview();
  const [slotRow, setSlotRow] = useState(0);
  const sheetTop = useRef(new Animated.Value(Number.MAX_SAFE_INTEGER)).current;
  const { state, dispatch, catalog } = controller;
  const [rest, setRest] = useState(state.sheet);
  const heading = useRef(state.sheet);
  heading.current = state.sheet;
  const emotes = state.mode === 'emotes';
  const covered = rest === 'full';
  const showSlots = emotes && catalog.status === 'ready' && !covered;
  const top = Math.max(insets.top + u(4), u(43));
  // Figma `Full`: the open sheet starts right under the header (pills row + 30 px).
  const headerBottom = top + control['pill-lg'] + space['30'];
  const config = useMemo(() => {
    const base = emotes ? EMOTES_SNAPS : WEARABLES_SNAPS;
    return area > headerBottom
      ? { ...base, full: (area - headerBottom) / area }
      : base;
  }, [emotes, area, headerBottom]);
  const heights = snapHeights(area, config);
  // How collapsed the sheet is, 0 at rest to 1 at peek, driven by the drawer on every frame: the
  // spotlight and the camera both ride it instead of switching states when the sheet lands.
  const collapsed = useRef(
    new Animated.Value(state.sheet === 'peek' ? 1 : 0),
  ).current;

  // The window covers the stage behind the sheet and is never cut or resized: the full body is
  // framed for the whole area and the sheet, drawn over it, covers what it covers. A category is
  // framed inside the strip the drawer leaves visible, so the camera rides the drawer.
  const visible = useCallback(
    (amount: number) =>
      Math.round(Math.max(0, area - amount - headerBottom) * PixelRatio.get()),
    [area, headerBottom],
  );
  const above = !emotes && framesAboveDrawer(state.tab);
  const slotsSpace = showSlots ? slotRow + SLOTS_GAP : 0;
  const clip = useCallback(
    (amount: number) => {
      if (!area) {
        return;
      }
      const span = heights.half - heights.peek;
      collapsed.setValue(
        span > 0 ? Math.max(0, (heights.half - amount) / span) : 0,
      );
      if (still) {
        sheetTop.setValue(area - amount - slotsSpace);
        return;
      }
      try {
        core().control(
          new Control.PreviewClip({ bottom: above ? visible(amount) : -1 }),
        );
      } catch {
        // The window is not open (yet): there is nothing to frame.
      }
    },
    [area, heights, collapsed, visible, above, still, sheetTop, slotsSpace],
  );

  return (
    // `box-none` all the way to the hole: a touch over the avatar has to fall through to the engine
    // on Android, where the shell only gets the touches no React view claims.
    <View style={styles.root} pointerEvents="box-none">
      <View
        pointerEvents="box-none"
        style={styles.area}
        onLayout={event => setArea(event.nativeEvent.layout.height)}
      >
        {tools ? (
          <BackpackStage
            center={width / 2}
            top={SPOTLIGHT.top}
            scale={SPOTLIGHT.scale}
            peek={SPOTLIGHT_PEEK}
            progress={collapsed}
          />
        ) : (
          <StageBackground bottom={heights.peek} />
        )}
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
          {tools ? (
            <HeaderRow controller={controller} filterFirst credits={credits} />
          ) : null}
        </View>
        <AvatarHole
          still={still}
          zoom={!emotes && cameraFocusFor(state.tab) === CameraFocus.Head}
          coverTop={sheetTop}
          ready={area > 0}
          loading={controller.dressing}
          style={
            still
              ? [styles.hole, { marginBottom: heights.peek + slotsSpace }]
              : styles.hole
          }
          clip={area > 0 && above ? visible(heights[state.sheet]) : undefined}
          // The native view reports vertical swipes; horizontal drags rotate the avatar.
          onSwipe={direction => {
            const next =
              ORDER[ORDER.indexOf(state.sheet) + (direction > 0 ? 1 : -1)];
            if (next) {
              dispatch({ type: 'sheet', sheet: next });
            }
          }}
        />
        {showSlots && (
          <View
            pointerEvents="box-none"
            style={[styles.slots, { bottom: heights[state.sheet] + SLOTS_GAP }]}
            onLayout={event => setSlotRow(event.nativeEvent.layout.height)}
          >
            <EmoteChip
              emote={chipEmote(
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
              onSelect={controller.selectEmoteSlot}
            />
          </View>
        )}
        {/* Hidden until measured: drawn before, the sheet shows a frame at the wrong height. */}
        <View
          style={[StyleSheet.absoluteFill, area === 0 && styles.unmeasured]}
          pointerEvents="box-none"
        >
          <BottomSheet
            snap={state.sheet}
            onSnapChange={sheet => dispatch({ type: 'sheet', sheet })}
            containerHeight={area || undefined}
            config={config}
            handle={!emotes}
            onMovingChange={moving => {
              if (!moving) {
                setRest(heading.current);
              }
            }}
            onVisibleChange={clip}
          >
            <SheetContent
              controller={controller}
              copy={copy}
              subRow={subRow}
              bottomInset={heights.full - heights[state.sheet]}
              entry={!tools}
            />
          </BottomSheet>
        </View>
        {tools ? (
          <FilterOverlay
            controller={controller}
            position={{
              // 8 px under the filter button, centred on the pill row.
              top: top + (control['pill-lg'] + control.sm) / 2 + space.xs,
              left: space['2xl'],
            }}
          />
        ) : null}
      </View>
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, backgroundColor: color.background.brand },
  /** Clipped so the sheet stops at the nav bar instead of running under it. */
  area: { flex: 1, overflow: 'hidden' },
  /** Figma `Header Content`: 48 px from the left edge. */
  header: { paddingHorizontal: space['2xl'] },
  hole: { flex: 1 },
  slots: { position: 'absolute', left: 0, right: 0 },
  unmeasured: { opacity: 0 },
});
