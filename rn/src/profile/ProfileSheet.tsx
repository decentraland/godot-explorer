import { ReactNode, useRef, useState } from 'react';
import {
  PixelRatio,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { AvatarHole } from '../backpack/AvatarStage';
import { core } from '../core';
import { Control } from '../core/native';
import {
  AppText,
  BottomSheet,
  colors,
  fonts,
  Icon,
  Snap,
  snapHeights,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { AboutFields } from './AboutFields';
import { EditButton } from './EditButton';
import { EquippedRow } from './EquippedRow';
import { LinkChips } from './LinkChips';
import { aboutMode, filledAboutKeys } from './logic';
import { Backdrop, ProfileBackdrop } from './ProfileBackdrop';
import { ProfileHeader } from './ProfileHeader';
import { ProfileSkeleton } from './ProfileSkeleton';
import type { EquippedItem, Profile } from './types';

const PEEK_DP = 124;
// Half is 584px from the top of the 1600px frame with About me, 718px without it.
const HALF_WITH_ABOUT = 0.635;
const HALF_NO_ABOUT = 0.551;

export type ProfileSheetProps = {
  /** `null` draws the loading skeleton. */
  profile: Profile | null;
  snap: Snap;
  onSnapChange: (snap: Snap) => void;
  footer?: ReactNode;
  /** False while another screen covers the tab: the Godot avatar draws above RN and must not show through. */
  avatarVisible?: boolean;
  backdrop?: Backdrop;
  /** Absent for someone else's profile: it is read-only. */
  onEdit?: () => void;
  onCopyName: () => void;
  onCopyAddress: () => void;
  onEquippedPress?: (item: EquippedItem) => void;
};

/** Own profile over the avatar: bottom sheet that rests at peek, half or full. */
export function ProfileSheet({
  profile,
  snap,
  onSnapChange,
  footer,
  avatarVisible = true,
  backdrop,
  onEdit,
  onCopyName,
  onCopyAddress,
  onEquippedPress,
}: ProfileSheetProps) {
  const { height } = useWindowDimensions();
  const [area, setArea] = useState(height);
  const areaTop = useRef(0);
  const areaRef = useRef<View>(null);
  const hasAbout = profile ? aboutMode(profile) !== 'none' : true;
  const screen = snapHeights(height, {
    peek: u(PEEK_DP),
    half: hasAbout ? HALF_WITH_ABOUT : HALF_NO_ABOUT,
    full: 1,
  });
  // The Figma snaps are measured on the whole frame; the sheet lives above the nav bar, so each
  // keeps its on-screen top by giving up the part the bar covers.
  const covered = height - area;
  const config = {
    peek: Math.max(screen.peek - covered, 0),
    half: (screen.half - covered) / area,
    full: 1,
  };
  return (
    <View style={styles.root}>
      <ProfileBackdrop variant={backdrop} />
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
        {/* Not gated on the snap: unmounting on the way to `full` killed the avatar before the
            sheet finished covering it. At `full` the sheet hides it. */}
        {/* No swipe on the avatar: a drag over the character turns it. The sheet moves by its
            handle, as the design system's sheet does everywhere else. */}
        {avatarVisible && (
          <AvatarHole
            inset={0.05}
            style={styles.hole}
          />
        )}
        <BottomSheet
          snap={snap}
          onSnapChange={onSnapChange}
          config={config}
          containerHeight={area}
          // The avatar window reaches down to `peek`: whatever the sheet covers above it is cut in
          // the engine, which on Android draws over the shell and would show the avatar on the card.
          onVisibleChange={visible => {
            try {
              core().control(
                new Control.PreviewClip({
                  bottom: Math.round(
                    (areaTop.current + area - visible) * PixelRatio.get(),
                  ),
                }),
              );
            } catch {
              // The window is not open yet: there is nothing to cut.
            }
          }}
        >
          <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={event => {
              scrollY.current = event.nativeEvent.contentOffset.y;
            }}
          >
            {snap === 'full' && (
              <View style={styles.close}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('PROFILE_CLOSE')}
                  onPress={() => onSnapChange('half')}
                  hitSlop={8}
                  style={({ pressed }) => [
                    styles.closeButton,
                    pressed && styles.closeButtonPressed,
                  ]}
                >
                  <Icon name="close" size={20} />
                </Pressable>
              </View>
            )}
            {profile ? (
              <Content
                profile={profile}
                onEdit={onEdit}
                onCopyName={onCopyName}
                onCopyAddress={onCopyAddress}
                onEquippedPress={onEquippedPress}
              />
            ) : (
              <ProfileSkeleton />
            )}
          </ScrollView>
        </BottomSheet>
      </View>
      {footer}
    </View>
  );
}

function Content({
  profile,
  onEdit,
  onCopyName,
  onCopyAddress,
  onEquippedPress,
}: Pick<
  ProfileSheetProps,
  'onEdit' | 'onCopyName' | 'onCopyAddress' | 'onEquippedPress'
> & { profile: Profile }) {
  const keys = filledAboutKeys(profile);
  const hasDescription = profile.description.trim().length > 0;
  return (
    <>
      <ProfileHeader
        profile={profile}
        size="portrait"
        onCopyName={onCopyName}
        onCopyAddress={onCopyAddress}
      />
      <View style={styles.edit}>
        {onEdit ? <EditButton onPress={onEdit} /> : null}
      </View>
      {(hasDescription || keys.length > 0) && (
        <Section title={t('PROFILE_ABOUT_ME')}>
          {hasDescription && (
            <AppText variant="body" style={styles.description}>
              {profile.description}
            </AppText>
          )}
          <View style={styles.fields}>
            <AboutFields profile={profile} keys={keys} columns={2} />
          </View>
        </Section>
      )}
      {profile.links.length > 0 && (
        <Section title={t('PROFILE_LINKS_CAPS')}>
          <LinkChips links={profile.links} />
        </Section>
      )}
      {profile.equipped.length > 0 && (
        <Section title={t('PROFILE_EQUIPPED')}>
          <EquippedRow items={profile.equipped} onPress={onEquippedPress} />
        </Section>
      )}
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="label" style={styles.sectionTitle}>
        {title}
      </AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, backgroundColor: colors.purple500 },
  // Full screen behind the sheet, as the Backpack's: the window is never resized, the engine cuts
  // it at the sheet's edge and frames the avatar for the strip left visible.
  hole: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  /** Clipped so the sheet stops at the nav bar instead of running under it. */
  area: { flex: 1, overflow: 'hidden' },
  content: { paddingHorizontal: u(24), paddingBottom: u(24) },
  close: { marginBottom: u(12), alignSelf: 'flex-start' },
  closeButton: {
    width: u(36),
    height: u(36),
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButtonPressed: { opacity: 0.8 },
  edit: { marginTop: u(26) },
  section: { marginTop: u(30) },
  sectionTitle: {
    fontSize: u(12),
    fontFamily: fonts.bold,
    color: colors.lavender,
    marginBottom: u(8),
  },
  description: { fontSize: u(13), lineHeight: u(19), color: colors.snow },
  fields: { marginTop: u(18) },
});
