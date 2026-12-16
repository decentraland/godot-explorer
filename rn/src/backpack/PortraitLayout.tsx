import { ComponentRef, useCallback, useMemo, useRef, useState } from 'react';
import {
  Animated,
  PixelRatio,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheet, colors, snapHeights, u } from '@dcl/ui-native';
import type { Snap, SnapConfig } from '@dcl/ui-native';
import { core } from '../core';
import { Control } from '../core/native';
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
import { SheetContent } from './SheetContent';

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
  credits,
  footer,
  onBack,
  tools = true,
}: LayoutProps) {
  const still = useStillAvatarPreview();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [area, setArea] = useState(0);
  const areaRef = useRef<ComponentRef<typeof View>>(null);
  const { state, dispatch, catalog } = controller;
  // The avatar window is sized for the snap the sheet rests at, not for the one it is heading to:
  // it keeps its size while the sheet slides over it.
  const [rest, setRest] = useState(state.sheet);
  const [slotRow, setSlotRow] = useState(0);
  const areaTop = useRef(0);
  const heading = useRef(state.sheet);
  heading.current = state.sheet;
  const emotes = state.mode === 'emotes';
  const config = emotes ? EMOTES_SNAPS : WEARABLES_SNAPS;
  const heights = snapHeights(area, config);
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
  const collapsed = useRef(new Animated.Value(state.sheet === 'peek' ? 1 : 0)).current;

  // The window covers the stage behind the sheet and is never cut: the sheet, drawn over it, hides
  // the part the camera should ignore. What the drawer leaves visible is what the avatar is framed
  // for, and the slots row is painted over the engine, so it is subtracted here too.
  // The drawer's position on every frame: the spotlight and the camera both ride it.
  const clip = useCallback(
    (amount: number) => {
      if (!area) {
        return;
      }
      const span = heights.full - heights.peek;
      collapsed.setValue(span > 0 ? (heights.full - amount) / span : 0);
      const framed = amount - (showSlots ? slotRow + SLOTS_GAP : 0);
      try {
        core().control(
          new Control.PreviewClip({
            bottom: Math.round(
              (areaTop.current + area - framed) * PixelRatio.get(),
            ),
          }),
        );
      } catch {
        // The window is not open (yet): there is nothing to frame.
      }
    },
    [area, heights, collapsed, showSlots, slotRow],
  );

  return (
    // `box-none` all the way to the hole: a touch over the avatar has to fall through to the engine
    // on Android, where the shell only gets the touches no React view claims.
    <View style={styles.root} pointerEvents="box-none">
      <View
        ref={areaRef}
        pointerEvents="box-none"
        style={styles.area}
        onLayout={event => {
          setArea(event.nativeEvent.layout.height);
          areaRef.current?.measureInWindow((_x, y) => {
            areaTop.current = y;
          });
        }}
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
          style={styles.hole}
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
        <BottomSheet
          snap={state.sheet}
          onSnapChange={sheet => dispatch({ type: 'sheet', sheet })}
          containerHeight={area || undefined}
          config={config}
          dragFromBody={false}
          onVisibleChange={follow}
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
  header: { paddingHorizontal: space['2xl'], alignItems: 'flex-start' },
  hole: { flex: 1 },
  slots: { position: 'absolute', left: 0, right: 0 },
  unmeasured: { opacity: 0 },
});
