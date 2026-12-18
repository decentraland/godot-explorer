import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AvatarHole } from '../backpack/AvatarStage';
import {
  AppText,
  colors,
  fonts,
  Icon,
  LinearFill,
  minTouchTarget,
  RadialFill,
  u,
} from '@dcl/ui-native';
import { t } from '../i18n';
import { AboutFields } from './AboutFields';
import { EditButton } from './EditButton';
import { EquippedRow } from './EquippedRow';
import { landscapeAbout, shortAddress } from './logic';
import { trackEvent } from '../analytics';
import { openMenu } from '../menu/drawerState';
import { BadgePanel, BadgeShelf, useBadges } from './BadgePanel';
import type { Place } from '../discover/api';
import { ProfileHeader } from './ProfileHeader';
import { ProfileSkeleton } from './ProfileSkeleton';
import type { EquippedItem, Profile } from './types';

const CLOSE_SIZE = u(29);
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
  const badges = useBadges(profile?.address);
  const [tab, setTab] = useState<'overview' | 'badges'>('overview');
  const [selected, setSelected] = useState<string>();
  const [actions, setActions] = useState(false);
  const openBadges = (id?: string) => {
    setActions(false);
    setSelected(id);
    setTab('badges');
    trackEvent('badges_tab_opened', { own: !!onEdit });
    if (id) trackEvent('badge_ui_click', { badge: id, source: 'overview' });
  };
  const overview = tab === 'overview';
  const body = (
    <View style={styles.row}>
      {avatarVisible && overview && (
        <AvatarHole
          style={fullscreen ? styles.holeFull : styles.hole}
          profile={avatarProfile}
        />
      )}
      <View
        style={[
          styles.flex,
          styles.content,
          fullscreen ? styles.contentFull : styles.contentCard,
          !overview && styles.panelInset,
        ]}
      >
        {profile && about ? (
          <>
            <View style={styles.header}>
              <View style={styles.flex}>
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
                  <EditButton compact onPress={onEdit} />
                ) : (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('MENU_SOCIAL_TAB_FRIENDS')}
                      hitSlop={Math.max(0, (minTouchTarget - CLOSE_SIZE) / 2)}
                      style={styles.friends}
                      onPress={() => {
                        onClose();
                        openMenu('social');
                      }}
                    >
                      <AppText variant="B4">
                        {t('MENU_SOCIAL_TAB_FRIENDS')}
                      </AppText>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('BADGES_ACTIONS')}
                      hitSlop={8}
                      style={styles.close}
                      onPress={() => setActions(!actions)}
                    >
                      <AppText variant="H3">⋮</AppText>
                    </Pressable>
                  </>
                )}
                {!fullscreen && (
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
            {actions && (
              <Pressable
                accessibilityRole="button"
                style={styles.menu}
                onPress={() => {
                  onCopyAddress();
                  setActions(false);
                }}
              >
                <AppText variant="B2">{t('PROFILE_COPY_ADDRESS')}</AppText>
              </Pressable>
            )}
            <View style={styles.tabs}>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: overview }}
                style={[styles.tab, overview && styles.active]}
                onPress={() => {
                  setTab('overview');
                  setActions(false);
                }}
              >
                <AppText variant="H6">{t('BADGES_OVERVIEW')}</AppText>
              </Pressable>
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: !overview }}
                style={[styles.tab, !overview && styles.active]}
                onPress={() => openBadges()}
              >
                <AppText variant="H6">{t('BADGES_TAB')}</AppText>
              </Pressable>
            </View>
            {overview ? (
              <ScrollView
                style={styles.flex}
                showsVerticalScrollIndicator={false}
              >
                <BadgeShelf source={badges} select={openBadges} />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('PROFILE_COPY_ADDRESS')}
                  hitSlop={Math.max(0, (minTouchTarget - 20) / 2)}
                  style={styles.wallet}
                  onPress={onCopyAddress}
                >
                  <Icon name="wallet" size={16} />
                  <AppText variant="B2">
                    {shortAddress(profile.address)}
                  </AppText>
                  <Icon name="copy" size={15} />
                </Pressable>
                {about.mode !== 'none' && (
                  <View style={styles.about}>
                    <AppText variant="label" style={styles.title}>
                      {t('PROFILE_ABOUT_ME')}
                    </AppText>
                    {about.showDescription && (
                      <AppText
                        variant="body"
                        numberOfLines={
                          expanded ? undefined : fullscreen ? 3 : 2
                        }
                        style={styles.description}
                      >
                        {profile.description}
                      </AppText>
                    )}
                    {about.keys.length > 0 && (
                      <View style={styles.fields}>
                        <AboutFields
                          profile={profile}
                          keys={about.keys}
                          columns={3}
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
              </ScrollView>
            ) : (
              <BadgePanel
                key={profile.address}
                source={badges}
                own={!!onEdit}
                initial={selected}
                onJump={onJump}
              />
            )}
          </>
        ) : (
          <ProfileSkeleton />
        )}
      </View>
    </View>
  );

  if (fullscreen) {
    return (
      <View style={styles.page}>
        <LinearFill
          stops={[
            { offset: 0, color: '#6A1CB0' },
            { offset: 1, color: '#3A0A63' },
          ]}
          angle={120}
        />
        <RadialFill
          cx={0.28}
          cy={0.65}
          rx={0.22}
          ry={0.55}
          stops={[
            { offset: 0, color: '#C13DFF', opacity: 0.55 },
            { offset: 1, color: '#C13DFF', opacity: 0 },
          ]}
        />
        {body}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('PROFILE_BACK')}
          onPress={onClose}
          hitSlop={12}
          style={styles.back}
        >
          <Icon name="chevronLeft" size={24} />
        </Pressable>
      </View>
    );
  }
  return (
    <View style={styles.page}>
      <View style={styles.card}>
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
  tabs: { flexDirection: 'row', gap: u(16), marginTop: u(4) },
  tab: {
    paddingVertical: u(9),
    borderBottomWidth: u(2),
    borderBottomColor: 'transparent',
  },
  active: { borderBottomColor: colors.ruby },
  wallet: {
    flexDirection: 'row',
    gap: u(6),
    alignItems: 'center',
    paddingVertical: u(10),
  },
  friends: {
    height: CLOSE_SIZE,
    backgroundColor: colors.black40,
    borderRadius: u(8),
    justifyContent: 'center',
    paddingHorizontal: u(10),
  },
  menu: {
    alignSelf: 'flex-end',
    backgroundColor: colors.purple550,
    padding: u(10),
    borderRadius: u(8),
  },
  contentFull: { paddingTop: u(28), paddingLeft: u(75), paddingRight: u(54) },
  header: { flexDirection: 'row', justifyContent: 'space-between' },
  buttons: { flexDirection: 'row', gap: u(10), alignItems: 'flex-start' },
  close: {
    width: CLOSE_SIZE,
    height: CLOSE_SIZE,
    borderRadius: u(8),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.black40,
  },
  about: { marginTop: u(4) },
  title: {
    fontSize: u(11),
    fontFamily: fonts.bold,
    color: colors.lavenderLight,
    marginBottom: u(6),
  },
  description: { fontSize: u(12), lineHeight: u(16), color: colors.snow },
  fields: { marginTop: u(8) },
  toggle: { alignSelf: 'flex-end', marginTop: u(6), height: TOGGLE_HEIGHT },
  toggleText: {
    fontFamily: fonts.bold,
    fontSize: u(11),
    color: colors.snow,
  },
  equipped: { marginTop: u(8) },
  back: { position: 'absolute', left: u(56), top: u(18) },
});
