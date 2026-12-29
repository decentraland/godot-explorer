import { useEffect, useRef, useState } from 'react';
import type { ImageSourcePropType } from 'react-native';
import { StreakDialog } from '@dcl/ui-native';
import type { StreakDialogButton } from '@dcl/ui-native';
import { trackClick, trackScreen } from '../analytics';
import {
  discoverShownIn,
  linkedEmail,
  startAddEmail,
  useAddEmailOpen,
} from '../addEmail/store';
import { StreakModalKind, type StreakModal } from '../core/native';
import { useCoreState } from '../core/useCoreState';
import { I18nKey, t } from '../i18n';
import { coreStreakApi, StreakApi } from './api';
import { isClaimKind, streakCopy, streakDays, streakScreen } from './copy';
import { useModalShowing } from '../modals/bridge';
import {
  closeStreak,
  currentStreak,
  openStreak,
  streakChanged,
  streakShown,
  takeLanding,
  useStreakLanded,
  useStreakOpen,
} from './store';

export type StreakClaimState = 'default' | 'loading' | 'claimed';

/** Where a gallery preview starts; `art` stands in for the fetched thumbnails. */
export type StreakPreview = {
  claim?: StreakClaimState;
  error?: 'failed' | 'network';
  guest?: boolean;
  art?: ImageSourcePropType[];
};

/** The acknowledgement each non-claim modal closes with, as 1.x reports the tap. */
const CTA: Partial<
  Record<StreakModalKind, { key: I18nKey; metric: string; secondary: boolean }>
> = {
  [StreakModalKind.Welcome]: {
    key: 'STREAK_LETS_GO',
    metric: 'STREAK_CTA_LETS_GO',
    secondary: false,
  },
  [StreakModalKind.Progress]: {
    key: 'STREAK_GOT_IT',
    metric: 'STREAK_CTA_GOT_IT',
    secondary: true,
  },
  [StreakModalKind.ProgressFinal]: {
    key: 'STREAK_GOT_IT',
    metric: 'STREAK_CTA_GOT_IT',
    secondary: true,
  },
  [StreakModalKind.LastDay]: {
    key: 'STREAK_GOT_IT',
    metric: 'STREAK_CTA_GOT_IT',
    secondary: true,
  },
  [StreakModalKind.Lost]: {
    key: 'STREAK_START_AGAIN',
    metric: 'STREAK_CTA_START_AGAIN',
    secondary: false,
  },
  [StreakModalKind.LostAfterCheckpoint]: {
    key: 'STREAK_START_AGAIN',
    metric: 'STREAK_CTA_START_AGAIN',
    secondary: false,
  },
};

/**
 * The streak modal over Discover. A guest's claim first adds an email (#3586's flow, which grants
 * its own reward); the modal then comes back and claims on its own, as the Figma flow draws it.
 */
export function StreakFlow({ api = coreStreakApi }: { api?: StreakApi }) {
  const open = useStreakOpen();
  const addingEmail = useAddEmailOpen() !== null;
  const landed = useStreakLanded();
  const modalShowing = useModalShowing();
  const [upgrading, setUpgrading] = useState(false);
  const tag = useCoreState().tag;
  const inWorld = tag === 'Loading' || tag === 'InWorld';
  const apiRef = useRef(api);
  apiRef.current = api;
  // A landing's modal that never rendered stays for the next one.
  const release = () => {
    const opening = currentStreak();
    if (opening?.landing && !opening.shown) {
      apiRef.current.requeueLanding();
    }
    closeStreak();
  };
  // A landing's celebration or reminder waits for whatever else is up to close, and for a world
  // entry the core state announces before Discover unmounts.
  useEffect(() => {
    if (
      !landed ||
      open ||
      addingEmail ||
      modalShowing ||
      upgrading ||
      inWorld
    ) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      takeLanding();
      const modal = api.landing();
      if (modal) {
        openStreak(modal, false, true);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [landed, open, addingEmail, modalShowing, upgrading, inWorld, api]);
  // A host unmount with the session still live must not lose a landing that never rendered.
  // `release` is left out: it reads `currentStreak()` and `apiRef`, so the first closure is never stale.
  useEffect(() => release, []);
  // A world entry (a deeplink, a push) with the modal open leaves no modal over the world.
  const wasInWorld = useRef(inWorld);
  useEffect(() => {
    const entered = inWorld && !wasInWorld.current;
    wasInWorld.current = inWorld;
    if (entered && currentStreak()) {
      release();
    }
  }, [inWorld]);
  useEffect(() => {
    if (!upgrading || addingEmail) {
      return;
    }
    setUpgrading(false);
    const modal = api.modal();
    if (modal) {
      openStreak(modal, linkedEmail() !== null);
    }
  }, [upgrading, addingEmail, api]);
  if (!open) {
    return null;
  }
  return (
    <StreakModalView
      key={open.id}
      id={open.id}
      api={api}
      modal={open.modal}
      claimNow={open.claim}
      onUpgrade={() => {
        closeStreak();
        setUpgrading(true);
        startAddEmail(discoverShownIn(), 'login_streak');
      }}
      onDone={closeStreak}
    />
  );
}

export function StreakModalView({
  id = 0,
  api,
  modal,
  claimNow = false,
  onUpgrade,
  onDone,
  preview,
}: {
  id?: number;
  api: StreakApi;
  modal: StreakModal;
  claimNow?: boolean;
  onUpgrade: () => void;
  onDone: () => void;
  preview?: StreakPreview;
}) {
  const [claim, setClaim] = useState<StreakClaimState>(
    preview?.claim ??
      (modal.kind === StreakModalKind.Complete ? 'claimed' : 'default'),
  );
  const [error, setError] = useState(preview?.error ?? null);
  const [guest, setGuest] = useState(preview?.guest ?? false);
  const [art, setArt] = useState<Record<string, string>>({});
  const [row, setRow] = useState({
    days: modal.days,
    completed: modal.completed,
  });
  // A ref, not state: a second tap in the same frame must already see the first one.
  const claiming = useRef(false);
  const screen = streakScreen(modal.kind);

  const claimRewards = async () => {
    if (claiming.current) {
      return;
    }
    claiming.current = true;
    if (await api.needsEmail()) {
      claiming.current = false;
      onUpgrade();
      return;
    }
    setError(null);
    setClaim('loading');
    const result = await api.claim();
    claiming.current = false;
    if (result === 'granted') {
      streakChanged();
      const after = api.modal();
      if (after) {
        setRow({ days: after.days, completed: after.completed });
      }
      setClaim('claimed');
    } else {
      setClaim('default');
      setError(result);
    }
  };

  useEffect(() => {
    if (preview) {
      return;
    }
    streakShown(id);
    trackScreen(screen);
    let live = true;
    api.needsEmail().then(
      answer => live && setGuest(answer),
      () => {},
    );
    api.thumbnails(modal.rewards.map(reward => reward.urn)).then(
      found => live && setArt(found),
      () => {},
    );
    if (claimNow) {
      claimRewards();
    }
    return () => {
      live = false;
    };
    // Once per opening: the modal is keyed by it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copy = streakCopy(modal);
  const claimed = claim === 'claimed';
  const items =
    preview?.art ??
    modal.rewards
      .filter(reward => art[reward.urn])
      .map(reward => ({ uri: art[reward.urn] }));
  const cta = CTA[modal.kind];
  const button: StreakDialogButton =
    cta && !isClaimKind(modal.kind)
      ? {
          label: t(cta.key),
          tone: cta.secondary ? 'secondary' : 'primary',
          onPress: () => {
            trackClick(cta.metric, screen);
            onDone();
          },
        }
      : {
          label: claimed
            ? t('REWARD_CLAIMED')
            : claim === 'loading'
            ? t('REWARD_CLAIMING')
            : t(
                modal.claimable.length > 1
                  ? 'STREAK_CLAIM_REWARDS'
                  : 'STREAK_CLAIM',
              ),
          tone: 'claim',
          loading: claim === 'loading',
          disabled: claimed,
          onPress: () => {
            claimRewards();
          },
        };

  return (
    <StreakDialog
      visible
      title={copy.title}
      body={copy.body}
      highlight={copy.highlight}
      lead={copy.lead}
      rewards={items}
      rewardClaimed={modal.rewardsClaimed || claimed}
      tag={t('STREAK_EXCLUSIVE_REWARD')}
      days={streakDays(row.days)}
      completed={row.completed}
      footer={t('STREAK_FOOTER')}
      footerNote={guest ? t('STREAK_FOOTER_GUEST') : undefined}
      error={
        error
          ? {
              lead: t('STREAK_CLAIM_FAILED_LEAD'),
              message: t(
                error === 'network'
                  ? 'STREAK_CLAIM_FAILED_CONNECTION'
                  : 'STREAK_CLAIM_FAILED',
              ),
            }
          : undefined
      }
      button={button}
      continueLabel={claimed ? t('REWARD_TAP_TO_CONTINUE') : undefined}
      onRequestClose={() => {
        if (claim !== 'loading') {
          onDone();
        }
      }}
    />
  );
}
