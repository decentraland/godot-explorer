import { useEffect, useState } from 'react';
import { useWindowDimensions } from 'react-native';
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
import { ProfileWindow } from './ProfileWindow';
import { equippedOf } from './equippedOf';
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
  // The core reports the equipped avatar only once the engine has one, so this fills in after the
  // preview opens.
  const equipped = useEquipped();

  // Someone else's profile: the HUD hands us an address and the screen is read-only.
  const wanted = params?.address;
  const ownAddress = state.profile?.address;
  // Keyed on the addresses, not on when ours lands: own loading must not refetch theirs.
  const isOwn = wanted !== undefined && wanted === ownAddress;
  const viewingOther = wanted !== undefined && !isOwn;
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
      .then(async found => {
        // Their equipped items come from their document, as 1.x did (`profile_equipped.gd`).
        const items = await equippedOf(wanted).catch(() => []);
        if (live) {
          setOther({ status: 'ready', profile: { ...found, equipped: items } });
        }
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
  if (viewingOther && other.status !== 'ready') {
    return (
      <ProfileWindow
        profile={null}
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
  const own = state.profile
    ? {
        ...state.profile,
        equipped: equipped.length > 0 ? equipped : state.profile.equipped,
      }
    : null;
  const profile =
    other.status === 'ready' ? other.profile : viewingOther ? null : own;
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
  };
  const address = () => copy(profile?.address ?? '', t('TOAST_ADDRESS_COPIED'));
  // Opened from the world the profile is a window over the blurred game, not the tab's sheet.
  if (nav.route.name === 'profile') {
    return (
      <ProfileWindow
        profile={profile}
        avatarVisible
        avatarProfile={other.status === 'ready' ? other.profile.address : ''}
        onClose={nav.pop}
        onJump={jumpToScene}
        onEdit={common.onEdit}
        onCopyAddress={address}
        onEquippedPress={playEmote}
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
        onClose={() => nav.setTab('explore')}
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
