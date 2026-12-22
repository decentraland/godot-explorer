import { useEffect, useState } from 'react';
import { Dimensions, useWindowDimensions } from 'react-native';
import { setOrientation } from '../platform/orientation';
import { useNav } from '../app/NavProvider';
import type { ScreenProps } from '../app/registry';
import { EmptyState, Snap, useToast } from '@dcl/ui-native';
import { core } from '../core';
import { Control } from '../core/native';
import { t } from '../i18n';
import { getProfileApi } from './api';
import { EditProfile } from './EditProfile';
import { enterPlaceChecked } from '../modals/destination';
import { recordPlayed } from '../discover/history';
import type { Place } from '../discover/api';
import { ProfileLandscape } from './ProfileLandscape';
import { PlayerWindow } from './PlayerWindow';
import { ProfileWindow } from './ProfileWindow';
import { ProfileSheet } from './ProfileSheet';
import { loadProfile, saveProfile, useProfile } from './store';
import { useEquipped } from './useEquipped';
import type { EquippedItem, Profile, ProfileDeployPayload } from './types';

/** Someone else's profile is a fetch of its own: it can fail, and it is never ours. */
type OtherProfile =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; profile: Profile }
  | { status: 'error' };

const playEmote = (item: EquippedItem) => {
  if (item.isEmote) {
    core().control(new Control.PlayPreviewEmote({ urn: item.id }));
  }
};

/** The Profile tab: bottom sheet over the avatar in portrait, the full-screen page in landscape. */
export function ProfileTab({ footer, params }: ScreenProps<'profile'>) {
  const state = useProfile();
  const nav = useNav();
  const toast = useToast();
  const { width, height } = useWindowDimensions();
  const [snap, setSnap] = useState<Snap>('half');

  // Someone else's profile: the HUD hands us an address and the screen is read-only.
  const wanted = params?.address;
  const ownAddress = state.profile?.address;
  // Keyed on the addresses, not on when ours lands: own loading must not refetch theirs.
  const isOwn =
    wanted !== undefined && wanted.toLowerCase() === ownAddress?.toLowerCase();
  const viewingOther = wanted !== undefined && !isOwn;
  const equipped = useEquipped(viewingOther ? wanted : undefined);
  const [other, setOther] = useState<OtherProfile>({ status: 'idle' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (wanted === undefined || isOwn) {
      setOther({ status: 'idle' });
      return;
    }
    let live = true;
    setOther({ status: 'loading' });
    getProfileApi()
      .getProfile(wanted)
      .then(found => {
        if (!live) return;
        setOther(
          found.address.toLowerCase() === wanted.toLowerCase()
            ? { status: 'ready', profile: found }
            : { status: 'error' },
        );
      })
      .catch(() => live && setOther({ status: 'error' }));
    return () => {
      live = false;
    };
  }, [wanted, isOwn, attempt]);

  useEffect(() => {
    loadProfile();
  }, []);

  // A profile that was asked for by address never falls back to ours: that would show the local
  // player's name and items under someone else's avatar.
  const remote =
    viewingOther &&
    other.status === 'ready' &&
    other.profile.address.toLowerCase() === wanted.toLowerCase()
      ? other.profile
      : null;
  if (viewingOther && !remote) {
    return (
      <ProfileWindow
        profile={null}
        avatarProfile={wanted}
        avatarVisible={false}
        status={other.status === 'error' ? 'error' : 'loading'}
        onRetry={() => setAttempt(n => n + 1)}
        onClose={nav.pop}
        onCopyAddress={() => {}}
      />
    );
  }
  if (!viewingOther && state.status === 'error') {
    return (
      <EmptyState
        icon="wifiOff"
        title={t('PROFILE_LOAD_FAILED')}
        actionLabel={t('COMMON_TRY_AGAIN')}
        onAction={loadProfile}
      />
    );
  }
  const viewed = viewingOther ? remote : state.profile;
  const profile = viewed && {
    ...viewed,
    equipped: equipped.items.length ? equipped.items : viewed.equipped,
  };
  const copy = (text: string, message: string) => {
    getProfileApi().copyText(text);
    toast(message, { icon: 'check' });
  };
  const jumpToScene = async (place: Place) => {
    try {
      if (await enterPlaceChecked(place)) {
        recordPlayed(place);
        if (nav.route.name === 'profile') nav.pop();
        else nav.push({ name: 'world', params: { place } });
      }
    } catch {
      toast(t('DISCOVER_ACTION_FAILED'));
    }
  };
  const common = {
    profile,
    onEdit: viewingOther ? undefined : () => nav.push({ name: 'profileEdit' }),
    onEquippedPress: playEmote,
    onRetryEquipped: equipped.retry,
  };
  const address = () => copy(profile?.address ?? '', t('TOAST_ADDRESS_COPIED'));
  // Opened from the world the profile is a window over the blurred game, not the tab's sheet.
  if (remote && profile) {
    return (
      <PlayerWindow
        key={profile.address}
        profile={profile}
        avatarVisible={nav.route.name === 'profile'}
        avatarProfile={profile.address}
        onClose={nav.pop}
        onJump={jumpToScene}
        onCopyAddress={address}
        onEquippedPress={playEmote}
        onRetryEquipped={equipped.retry}
      />
    );
  }
  if (params !== undefined || (nav.route.name === 'profile' && !footer)) {
    return (
      <ProfileWindow
        profile={profile}
        avatarVisible={nav.route.name === 'profile'}
        onClose={nav.pop}
        onJump={jumpToScene}
        onEdit={common.onEdit}
        onCopyAddress={address}
        onEquippedPress={playEmote}
        onRetryEquipped={equipped.retry}
      />
    );
  }
  if (width > height) {
    return (
      <ProfileLandscape
        {...common}
        onJump={jumpToScene}
        fullscreen
        avatarVisible={!viewingOther && nav.route.name === 'home'}
        onClose={nav.back}
        onCopyAddress={address}
      />
    );
  }
  return (
    <ProfileSheet
      {...common}
      snap={snap}
      onSnapChange={setSnap}
      avatarVisible={nav.route.name === 'home'}
      footer={footer}
      onCopyName={() =>
        copy(
          profile ? `${profile.name}#${profile.tag}` : '',
          t('TOAST_NAME_COPIED'),
        )
      }
      onCopyAddress={address}
    />
  );
}

/** Edit Profile as a pushed route: SAVE closes at once and deploys in the background. */
export function ProfileEditRoute() {
  const state = useProfile();
  const nav = useNav();
  const toast = useToast();
  const [names, setNames] = useState<string[]>([]);

  useEffect(() => {
    const { width, height } = Dimensions.get('window');
    if (width <= height) return;
    setOrientation('portrait');
    return () => setOrientation('landscape');
  }, []);

  useEffect(() => {
    let live = true;
    getProfileApi()
      .getNames()
      .then(found => live && setNames(found))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!state.profile) {
    return null;
  }
  const save = (patch: ProfileDeployPayload) => {
    nav.pop();
    saveProfile(patch).then(ok =>
      toast(ok ? t('PROFILE_SAVED') : t('PROFILE_SAVE_FAILED'), {
        icon: ok ? 'check' : 'warning',
      }),
    );
  };
  return (
    <EditProfile
      profile={state.profile}
      names={names}
      onClose={nav.pop}
      onSave={save}
    />
  );
}
