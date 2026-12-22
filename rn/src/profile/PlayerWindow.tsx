import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from 'react';
import { Linking } from 'react-native';
import { useToast } from '@dcl/ui-native';
import { core } from '../core';
import { t } from '../i18n';
import { socialSession, subscribeSocial, type SocialSession } from '../social';
import { isAddress } from '../social/api';
import type { PlayerAction, PlayerState } from './PlayerActions';
import { ProfileWindow } from './ProfileWindow';
import type { Profile } from './types';

type Props = Omit<
  ComponentProps<typeof ProfileWindow>,
  'profile' | 'onEdit' | 'player'
> & { profile: Profile };

export function PlayerWindow(props: Props) {
  const session = useSyncExternalStore(subscribeSocial, socialSession);
  const address = props.profile.address.toLowerCase();
  const owner = session && core().address()?.toLowerCase();
  if (
    !session ||
    !owner ||
    !isAddress(owner) ||
    !isAddress(address) ||
    owner === address
  ) {
    return <ProfileWindow {...props} />;
  }
  return (
    <ConnectedPlayer
      key={`${owner}:${address}`}
      {...props}
      session={session}
      owner={owner}
    />
  );
}

function ConnectedPlayer({
  session,
  owner,
  ...props
}: Props & { session: SocialSession; owner: string }) {
  const address = props.profile.address.toLowerCase();
  const toast = useToast();
  const [state, setState] = useState<PlayerState>({ relationship: 'loading' });
  const [attempt, retry] = useState(0);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    let generation = 0;
    let active = true;
    const refresh = () => {
      const mine = ++generation;
      setState(prev => ({ ...prev, relationship: 'loading' }));
      Promise.all([
        session.relationship(address),
        session.loadMutes().then(
          () => true,
          () => false,
        ),
      ])
        .then(([relationship, canMute]) => {
          if (mine === generation)
            setState(prev => ({
              ...prev,
              relationship,
              muted: session.isMuted(address),
              muteFailed: !canMute,
            }));
        })
        .catch(() => {
          if (mine === generation) setState({ relationship: 'error' });
        });
    };
    refresh();
    session
      .mutual(address)
      .then(mutual => {
        if (active && mutual) setState(prev => ({ ...prev, mutual }));
      })
      .catch(() => {});
    const unsubscribe = session.subscribePlayer(address, refresh);
    return () => {
      active = false;
      mounted.current = false;
      generation++;
      unsubscribe();
    };
  }, [session, address, attempt]);

  const run = async (action: PlayerAction) => {
    if (
      writing.current ||
      !mounted.current ||
      socialSession() !== session ||
      core().address()?.toLowerCase() !== owner
    )
      return;
    if (action === 'retry') {
      setState({ relationship: 'loading' });
      retry(n => n + 1);
      return;
    }
    writing.current = true;
    setBusy(true);
    try {
      if (action === 'report') {
        const { host } = core().urls();
        await Linking.openURL(
          `${host}/report/players?player_address=${owner}&reported_address=${address}`,
        );
      } else if (action === 'mute' || action === 'unmute') {
        await session.setMuted(address, action === 'mute');
      } else {
        await session[action](address);
      }
    } catch {
      if (mounted.current && session === socialSession()) {
        toast(t('MENU_ACTION_FAILED'));
        retry(n => n + 1);
      }
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return <ProfileWindow {...props} player={{ ...state, busy, run }} />;
}
