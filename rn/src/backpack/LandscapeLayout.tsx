import {
  PixelRatio,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppText,
  colors,
  control,
  CreditsBadge,
  layout,
  space,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { AvatarHole, BackpackStage, StageBackground } from './AvatarStage';
import { PILL_WIDTH } from './BackpackHeader';
import { useStillAvatarPreview } from './stillPreview';
import {
  BackButton,
  FilterOverlay,
  HeaderRow,
  LayoutProps,
} from './BackpackChrome';
import { EmoteChip } from './EmoteChip';
import { chipEmote } from './emoteLogic';
import { EmoteSlots } from './EmoteSlots';
import { SheetContent } from './SheetContent';
import { cameraFocusFor } from './taxonomy';
import { CameraFocus } from '../core/native';

const PANEL_WIDTH = u(312 + 48);
/** Figma `Frame 1`: from the Emotes pill to the filter button (no token). */
const FILTER_GAP = u(48);
/** Figma `Filter-Menu`: the menu's width, its right edge under the filter button's. */
const MENU_WIDTH = u(164);
/** Figma `Avatar`: the space above and below it. */
const AVATAR_TOP = u(38);
const AVATAR_BOTTOM = u(14);
/** Figma `Emote toast`: the space below it, and from the screen's bottom to its top. */
const TOAST_BOTTOM = u(23.5);
const TOAST_TOP = u(51.5);
/** Figma `Avatar Background`: it starts above the screen. */
const SPOTLIGHT_TOP = -u(180.5);
/** Figma `IAP-IOS-Landscape`: `Badge/Credits` right of the avatar's feet, from the avatar's centre
 * line and from the screen's bottom. */
const CREDITS_LEFT = u(103);
const CREDITS_BOTTOM = u(26.5);

/** Avatar on the left, tabs / slots / grid on the right; no sheet and no bottom navigation. */
export function LandscapeLayout({
  controller,
  copy,
  subRow,
  credits,
  onBack,
  tools = true,
}: LayoutProps) {
  const still = useStillAvatarPreview();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { state, catalog } = controller;
  const emotes = state.mode === 'emotes';
  const top = insets.top + u(16);
  const slotsReady = emotes && catalog.status === 'ready';
  // Zoomed in on the head, the body must run off the screen, not end above its bottom.
  const zoomed = !emotes && cameraFocusFor(state.tab) === CameraFocus.Head;
  const belowBody = slotsReady ? TOAST_TOP : AVATAR_BOTTOM;
  const marginBottom = zoomed ? 0 : belowBody;
  const marginTop = insets.top + AVATAR_TOP;
  const holeHeight = Math.max(0, window.height - marginTop - marginBottom);
  const right = Math.max(insets.right, u(30));
  const stageWidth = window.width - PANEL_WIDTH - right;
  // Figma `Frame 1`: the pills centred over the avatar, the filter button after them.
  const filterRight =
    stageWidth / 2 + PILL_WIDTH + space['20'] / 2 + FILTER_GAP + control.sm;

  return (
    <View style={styles.root}>
      {tools ? (
        <BackpackStage center={stageWidth / 2} top={SPOTLIGHT_TOP} />
      ) : (
        <StageBackground />
      )}
      {/* The engine draws over RN here, so the avatar must end above the emote toast. */}
      <AvatarHole
        loading={controller.dressing}
        still={still}
        zoom={zoomed}
        clip={Math.round(holeHeight * PixelRatio.get())}
        style={[
          styles.hole,
          {
            marginTop,
            marginBottom,
          },
        ]}
      />
      {slotsReady && (
        <View
          pointerEvents="none"
          style={[styles.toast, { width: stageWidth }]}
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
        </View>
      )}
      {credits != null && (
        <CreditsBadge
          amount={credits}
          style={[
            styles.credits,
            { left: stageWidth / 2 + CREDITS_LEFT, bottom: CREDITS_BOTTOM },
          ]}
        />
      )}
      <View
        pointerEvents="box-none"
        style={[styles.header, { top, width: stageWidth }]}
      >
        {tools ? (
          <HeaderRow
            controller={controller}
            filterGap={FILTER_GAP}
            pillGap={space['20']}
          />
        ) : null}
      </View>
      {onBack ? (
        <BackButton
          onPress={onBack}
          size={27}
          style={{ left: u(51.5), top: top - u(2.5) }}
        />
      ) : null}
      <View
        style={[
          styles.panel,
          { marginRight: right, paddingTop: insets.top + u(12) },
        ]}
      >
        {emotes ? (
          <View style={styles.wheel}>
            <AppText variant="tab" style={styles.wheelLabel}>
              {t('BACKPACK_WHEEL')}
            </AppText>
            <View style={styles.wheelRow}>
              {slotsReady ? (
                <EmoteSlots
                  fade
                  slots={controller.emoteSlots}
                  emotes={catalog.emotes}
                  selected={state.emoteSlot}
                  flash={state.equippedToast}
                  onSelect={controller.selectEmoteSlot}
                />
              ) : null}
            </View>
          </View>
        ) : null}
        <SheetContent
          controller={controller}
          copy={copy}
          subRow={subRow}
          bottomInset={u(16)}
          fade
        />
      </View>
      {tools ? (
        <FilterOverlay
          controller={controller}
          position={{ top: top + u(33), left: filterRight - MENU_WIDTH }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    backgroundColor: colors.brand,
  },
  hole: { flex: 1 },
  toast: { position: 'absolute', left: 0, bottom: TOAST_BOTTOM },
  header: { position: 'absolute', left: 0 },
  credits: { position: 'absolute' },
  panel: { width: PANEL_WIDTH },
  /** Figma `EmoteWheel`: 44 px above the cards, part of it the row's own ring padding. */
  wheel: { paddingTop: space.xs, paddingBottom: space['44'] - space.xs },
  /** Figma `Tab/Underline` at rest, as a title. */
  wheelLabel: {
    height: space['56'],
    paddingTop: space.xs,
    paddingHorizontal: layout.gutter + space['3xs'],
  },
  /** Keeps its height while the catalog loads. The row pads 4 dp for its rings. */
  wheelRow: { height: u(56) + 2 * space.xs, marginTop: -space.xs },
});
