import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AvatarHole } from '../backpack/AvatarStage';
import {
  AppText,
  AvatarBackground,
  BrandBackground,
  Button,
  colors,
  control,
  fonts,
  Icon,
  LinearFill,
  minTouchTarget,
  ProfilePicture,
  radius,
  space,
  Spinner,
  Tabs,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { AboutFields } from './AboutFields';
import { LinkChips } from './LinkChips';
import { EquippedRow } from './EquippedRow';
import { landscapeAbout, shortAddress } from './logic';
import { trackEvent } from '../analytics';
import { PlayerActions, type PlayerControls } from './PlayerActions';
import { BadgePanel, BadgeShelf, useBadges } from './BadgePanel';
import type { Place } from '../discover/api';
import { ProfileHeader } from './ProfileHeader';
import { ProfileSkeleton } from './ProfileSkeleton';
import type { EquippedItem, Profile } from './types';

const CLOSE_SIZE = control.sm;
const TOGGLE_HEIGHT = u(12);

const CARD_STOPS = [
  { offset: 0, color: '#431478' },
  { offset: 0.6, color: '#2E0A50' },
  { offset: 1, color: '#7A2BB0' },
];

export type ProfileLandscapeProps = {
  /** `null` draws the loading skeleton. */
  profile: Profile | null;
  /** Full-screen page (back chevron) instead of the floating card (X). */
  fullscreen?: boolean;
  /** Off while another route covers the page: the preview would keep the engine on top of it. */
  avatarVisible?: boolean;
  /** Whose avatar the hole shows; empty is the player's own. */
  avatarProfile?: string;
  initialExpanded?: boolean;
  player?: PlayerControls;
  initialCategory?: 'All' | 'Scene';
  badgeSource?: ReturnType<typeof useBadges>;
  portrait?: boolean;
  onClose: () => void;
  onJump?: (place: Place) => void;
  /** Absent for someone else's profile: it is read-only. */
  onEdit?: () => void;
  onCopyAddress: () => void;
  onEquippedPress?: (item: EquippedItem) => void;
  onRetryEquipped?: () => void;
};

/** Landscape profile: avatar hole on the left, header, About me (see more / less) and Equipped on the right. */
export function ProfileLandscape({
  profile,
  fullscreen = false,
  avatarVisible = true,
  avatarProfile = '',
  initialExpanded = false,
  player,
  initialCategory,
  badgeSource,
  portrait = false,
  onClose,
  onJump,
  onEdit,
  onCopyAddress,
  onEquippedPress,
  onRetryEquipped,
}: ProfileLandscapeProps) {
  const [expanded, setExpanded] = useState(initialExpanded);
  const about = profile ? landscapeAbout(profile, expanded) : null;
  const toggleLabel = t(
    about?.toggle === 'less' ? 'PROFILE_SEE_LESS' : 'PROFILE_SEE_MORE',
  );
  const liveBadges = useBadges(badgeSource ? undefined : profile?.address);
  const badges = badgeSource ?? liveBadges;
  const [tab, setTab] = useState<'overview' | 'badges'>(
    initialCategory ? 'badges' : 'overview',
  );
  const widePlayer = fullscreen && !!avatarProfile;
  const [selected, setSelected] = useState<string>();
  const mutual = player?.mutual;
  const openBadges = (id?: string) => {
    setSelected(id);
    setTab('badges');
    trackEvent('badges_tab_opened', { own: !!onEdit });
    if (id) trackEvent('badge_ui_click', { badge: id, source: 'overview' });
  };
  const overview = tab === 'overview';
  const body = (
    <View style={styles.row}>
      {overview && !widePlayer && avatarVisible && (
        <AvatarHole
          style={fullscreen ? styles.holeFull : styles.hole}
          profile={avatarProfile}
          clip={-2}
        />
      )}
      {widePlayer && (
        <View style={styles.playerStage}>
          {!profile && (
            <View style={styles.playerHole}>
              <Spinner size={75} />
            </View>
          )}
          {overview && avatarVisible && (
            <AvatarHole
              style={styles.playerHole}
              profile={avatarProfile}
              clip={-2}
            />
          )}
          {overview && profile && mutual && (
            <View style={styles.mutual}>
              {mutual.faces.map(face => (
                <View key={face.address} style={styles.face}>
                  <ProfilePicture
                    size={20}
                    uri={face.picture}
                    backdrop={colors.exoticTint}
                  />
                </View>
              ))}
              <AppText variant="Caption3" style={styles.count}>
                {t(
                  mutual.count === 1 ? 'PROFILE_MUTUAL_ONE' : 'PROFILE_MUTUAL',
                  { count: mutual.count },
                )}
              </AppText>
            </View>
          )}
        </View>
      )}
      <View
        style={[
          styles.flex,
          styles.content,
          fullscreen ? styles.contentFull : styles.contentCard,
          !overview && !widePlayer && styles.panelInset,
        ]}
      >
        {profile && about ? (
          <>
            <View style={[styles.header, portrait && styles.portraitHeader]}>
              <View
                style={[
                  !portrait && styles.flex,
                  widePlayer && styles.playerName,
                ]}
              >
                <ProfileHeader
                  profile={profile}
                  size="landscape"
                  showAddress={false}
                  onCopyName={() => {}}
                  onCopyAddress={onCopyAddress}
                />
              </View>
              <View style={styles.buttons}>
                {onEdit ? (
                  <Button
                    small
                    tone="outline"
                    icon="editPen"
                    label={t('PROFILE_EDIT_PROFILE_CAPS')}
                    onPress={onEdit}
                  />
                ) : player ? (
                  <PlayerActions name={profile.name} player={player} />
                ) : null}
                {(!fullscreen || (widePlayer && !overview)) && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('PROFILE_CLOSE')}
                    onPress={onClose}
                    hitSlop={Math.max(0, (minTouchTarget - CLOSE_SIZE) / 2)}
                    style={styles.close}
                  >
                    <Icon name="close" size={14} strokeWidth={2.4} />
                  </Pressable>
                )}
              </View>
            </View>
            <View style={styles.tabs}>
              <Tabs
                items={[
                  { key: 'overview', label: t('BADGES_OVERVIEW') },
                  { key: 'badges', label: t('BADGES_TAB') },
                ]}
                active={tab}
                gap={22}
                onChange={next => {
                  if (next === 'badges') openBadges();
                  else {
                    setTab('overview');
                  }
                }}
              />
            </View>
            {overview ? (
              <ScrollView
                style={styles.flex}
                showsVerticalScrollIndicator={false}
              >
                <BadgeShelf
                  source={badges}
                  select={openBadges}
                  player={widePlayer}
                />
                <View style={styles.panel}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('PROFILE_COPY_ADDRESS')}
                    hitSlop={Math.max(0, (minTouchTarget - 20) / 2)}
                    style={styles.wallet}
                    onPress={onCopyAddress}
                  >
                    <Icon name="wallet" size={widePlayer ? 24 : 16} />
                    <AppText variant="B4">
                      {shortAddress(profile.address)}
                    </AppText>
                    <Icon name="copy" size={widePlayer ? 20 : 15} />
                  </Pressable>
                  {about.mode !== 'none' && (
                    <View style={styles.about}>
                      <AppText
                        variant="label"
                        style={[styles.title, widePlayer && styles.playerTitle]}
                      >
                        {t('PROFILE_ABOUT_ME')}
                      </AppText>
                      {about.showDescription && (
                        <AppText
                          variant="body"
                          numberOfLines={
                            expanded
                              ? undefined
                              : fullscreen || portrait
                              ? 3
                              : 2
                          }
                          style={styles.description}
                        >
                          {profile.description}
                        </AppText>
                      )}
                      {about.keys.length > 0 && (
                        <View
                          style={[
                            styles.fields,
                            fullscreen && styles.fullFields,
                          ]}
                        >
                          <AboutFields
                            profile={profile}
                            keys={about.keys}
                            columns={fullscreen ? 2 : 3}
                          />
                        </View>
                      )}
                      {about.toggle && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={toggleLabel}
                          onPress={() => setExpanded(!expanded)}
                          hitSlop={Math.max(
                            0,
                            (minTouchTarget - TOGGLE_HEIGHT) / 2,
                          )}
                          style={styles.toggle}
                        >
                          <AppText variant="label" style={styles.toggleText}>
                            {toggleLabel}
                          </AppText>
                        </Pressable>
                      )}
                    </View>
                  )}
                  {(profile.equipped.length > 0 || onRetryEquipped) && (
                    <View style={styles.equipped}>
                      <AppText variant="label" style={styles.title}>
                        {t('PROFILE_EQUIPPED')}
                      </AppText>
                      <EquippedRow
                        items={profile.equipped}
                        onPress={onEquippedPress}
                        onRetry={onRetryEquipped}
                      />
                    </View>
                  )}
                  {profile.links.length > 0 && (
                    <View style={styles.links}>
                      <AppText
                        variant="Title/Section Caps Small"
                        style={styles.title}
                      >
                        {t('PROFILE_LINKS_CAPS')}
                      </AppText>
                      <LinkChips links={profile.links} />
                    </View>
                  )}
                </View>
              </ScrollView>
            ) : (
              <BadgePanel
                key={profile.address}
                source={badges}
                widePlayer={widePlayer}
                initialCategory={initialCategory}
                own={!!onEdit}
                initial={selected}
                onJump={onJump}
              />
            )}
          </>
        ) : (
          <ProfileSkeleton player={widePlayer} />
        )}
      </View>
    </View>
  );

  if (fullscreen) {
    return (
      <View style={styles.page}>
        <BrandBackground glow />
        <AvatarBackground style={styles.spotlight} />
        {body}
        {(!widePlayer || overview) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('PROFILE_BACK')}
            onPress={onClose}
            hitSlop={12}
            style={styles.back}
          >
            <Icon name="chevronLeft" size={24} />
          </Pressable>
        )}
      </View>
    );
  }
  return (
    <View style={styles.page}>
      <View style={portrait ? styles.flex : styles.card}>
        <LinearFill stops={CARD_STOPS} angle={145} />
        {body}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(20,4,34,0.7)' },
  card: {
    position: 'absolute',
    top: u(25),
    bottom: u(25),
    left: u(52),
    right: u(80),
    borderRadius: u(16),
    overflow: 'hidden',
  },
  row: { flex: 1, flexDirection: 'row' },
  hole: { width: u(168) },
  holeFull: { width: u(150), marginLeft: u(95) },
  content: { paddingBottom: u(16) },
  contentCard: { paddingTop: u(14), paddingRight: u(16), paddingLeft: u(10) },
  panelInset: { paddingLeft: u(20) },
  spotlight: { left: -u(154.5), top: -u(191), width: u(686), height: u(737.5) },
  tabs: { marginTop: space.lg, marginBottom: space['20'] },
  panel: {
    marginTop: space['20'],
    paddingVertical: space.lg,
    paddingHorizontal: space.xl,
    backgroundColor: colors.black20,
    borderTopLeftRadius: u(7),
    borderTopRightRadius: u(7),
  },
  links: { marginTop: space.lg },
  wallet: {
    flexDirection: 'row',
    gap: space['20'],
    alignItems: 'center',
    minHeight: space['2xl'],
  },

  playerName: { paddingTop: space['3xs'] },
  portraitHeader: { flexDirection: 'column', gap: space.md },
  playerStage: { width: u(245) },
  playerHole: {
    position: 'absolute',
    left: u(112),
    top: u(38),
    width: u(152),
    bottom: u(59),
    alignItems: 'center',
    justifyContent: 'center',
  },
  mutual: {
    position: 'absolute',
    left: u(54),
    width: u(265.5),
    bottom: space.xl,
    height: u(36),
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  face: { marginRight: -space['20'] },
  count: {
    marginLeft: space['30'],
    fontFamily: fonts.semibold,
    color: colors.lavenderLight,
    lineHeight: u(12),
  },
  contentFull: {
    paddingTop: u(29),
    paddingLeft: u(74.5),
    paddingRight: u(53.5),
    paddingBottom: 0,
  },
  header: { flexDirection: 'row', justifyContent: 'space-between' },
  buttons: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  close: {
    width: CLOSE_SIZE,
    height: CLOSE_SIZE,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.black40,
  },
  about: { marginTop: space.lg },
  playerTitle: { marginBottom: space.xs, lineHeight: u(13.5) },
  title: {
    fontSize: u(11),
    fontFamily: fonts.bold,
    color: colors.lavenderLight,
    marginBottom: u(6),
  },
  description: { fontSize: u(12), lineHeight: u(14.5), color: colors.snow },
  fields: { marginTop: space.md },
  fullFields: { maxWidth: u(344) },
  toggle: { alignSelf: 'flex-end', marginTop: u(6), height: TOGGLE_HEIGHT },
  toggleText: {
    fontFamily: fonts.semibold,
    fontSize: u(9),
    lineHeight: u(11),
    color: colors.link,
    textDecorationLine: 'underline',
  },
  equipped: { marginTop: space.lg },
  back: { position: 'absolute', left: u(56), top: u(18) },
});
