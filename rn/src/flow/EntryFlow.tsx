import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { BackHandler, Keyboard, Platform } from 'react-native';
import { Dialog } from '@dcl/ui-native';
import {
  acceptTerms,
  alreadySignedIn,
  authCode,
  cancelSignIn,
  hasNativeWallet,
  nameTag,
  sendEmailCode,
  signInWithMetaMask,
  signOut,
  startBrowserSignIn,
  startGuest,
  verifyEmailCode,
  welcome,
  whenSignedIn,
} from './auth';
import { core } from '../core';
import type { Place } from '../discover/api';
import { useApi } from '../discover/ApiContext';
import { ftuePlaces } from '../discover/ftue';
import { UpdateDecision } from '../core/native';
import { UpdateAvailable } from './UpdateAvailable';
import { AvatarCustomize } from './AvatarCustomize';
import { preloadCatalog } from '../backpack/useCatalog';
import { takePreviewLaunch, whenInitialLinkRouted } from './launchLink';
import { askNotificationPermission } from '../notifications/push';
import { AuthOtpEntercode } from './AuthOtpEntercode';
import { FtueStep } from './FtueStep';
import { initialFlow, reduceFlow } from './flowMachine';
import { applyLook } from './presetAvatars';
import type { Look } from './presetAvatars';
import { AvatarCreate, PreviewArea, Comeback } from './previewScreens';
import {
  AccountHome,
  AuthOtpStart,
  AccountGuestCreate,
  AvatarNaming,
  AuthHome,
  DclSplash,
  AuthBrowserOpen,
  AuthVerify,
} from './screens';
import { t } from '../i18n';

const RESEND_WAIT_MS = 2 * 60 * 1000;

/** Portrait-only entry flow: splash → account → (auth) → avatar → name → FTUE → app. */
export function EntryFlow({
  onDone,
  onJumpIn,
}: {
  onDone: () => void;
  onJumpIn?: (place: Place) => Promise<boolean>;
}) {
  const [flow, dispatch] = useReducer(reduceFlow, initialFlow);
  const { step, provider } = flow;
  const api = useApi();
  const previewLaunch = useRef(false);
  previewLaunch.current = flow.preview;

  useEffect(() => {
    if (step === 'done') {
      onDone();
    }
  }, [step, onDone]);

  // Ahead of the FTUE gate, so deciding the single-place bypass never waits on the network.
  useEffect(() => {
    if (step === 'avatar_create') {
      ftuePlaces(api);
      preloadCatalog();
    }
  }, [step, api]);

  // Only an account without a profile reaches the FTUE after its avatar: it was made here.
  useEffect(() => {
    if (step === 'ftue') {
      try {
        core().ftueMarkNewPlayer();
      } catch {
        // Signed out meanwhile: there is no account to remember.
      }
    }
  }, [step]);

  const [busy, setBusy] = useState(false);
  const [preset, setPreset] = useState<string | null>(null);
  // What EDIT started from. Kept when back from the name reopens the editor: DISCARD drops it all.
  const beforeEdit = useRef<Look | null>(null);
  const saving = useRef(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [unsavedName, setUnsavedName] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  // Every code is sent with a 2 minute wait before the next one can be asked for.
  const [resendAt, setResendAt] = useState(0);
  // Figma: "Opening browser..." until the browser hands the login back, then "Loading..." while the
  // profile is read.
  const [returned, setReturned] = useState(false);
  useEffect(() => setReturned(false), [step]);
  // Set while the signed-in account can't be read: RETRY resolves it.
  const [unread, setUnread] = useState<{ retry: () => void } | null>(null);
  const [rereading, setRereading] = useState(false);
  // Never guesses: an account taken for a new one gets its name and its look made over.
  const readAccount = useCallback(async () => {
    for (;;) {
      try {
        const account = await welcome();
        setUnread(null);
        return account;
      } catch {
        setRereading(false);
        await new Promise<void>(retry => setUnread({ retry }));
        setRereading(true);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const succeeded = async () => {
      acceptTerms().catch(() => {});
      setReturned(true);
      try {
        const result = await welcome();
        if (!cancelled) {
          dispatch({ type: 'authSucceeded', ...result });
        }
      } catch (error) {
        failed(error);
      }
    };
    const failed = (error?: unknown) =>
      !cancelled &&
      dispatch({
        type: 'authFailed',
        message:
          error instanceof Error && error.message === 'sign_in_other_request'
            ? t('AUTH_SIGN_IN_OTHER_REQUEST')
            : (error as { code?: string } | undefined)?.code ===
              'metamask_missing'
            ? t('FLOW_METAMASK_MISSING')
            : t('FLOW_SIGN_IN_FAILED'),
      });
    if (
      step === 'auth_browser_open' &&
      provider === 'wallet' &&
      hasNativeWallet()
    ) {
      signInWithMetaMask().then(succeeded, error => {
        if (alreadySignedIn()) {
          succeeded();
          return;
        }
        if (!cancelled) {
          cancelSignIn();
        }
        failed(error);
      });
    } else if (
      step === 'auth_browser_open' &&
      (provider === 'google' || provider === 'apple' || provider === 'wallet')
    ) {
      try {
        startBrowserSignIn(provider === 'wallet' ? 'wallet_connect' : provider);
      } catch {
        // A recovered session can land while the user taps: the core refuses to begin a sign-in
        // when one is already done, and the flow simply moves on.
        if (!alreadySignedIn()) {
          failed();
          return () => {
            cancelled = true;
          };
        }
      }
      whenSignedIn().then(succeeded, failed);
    } else if (step === 'account_guest_create') {
      startGuest().then(
        // One guest per device: the core hands back the same account, and one that already has a
        // name is welcomed back instead of being made again (a preview launch skips the avatar).
        async () => {
          if (cancelled) {
            return;
          }
          if (!previewLaunch.current) {
            const result = await readAccount();
            if (cancelled) {
              return;
            }
            if (result.hasProfile) {
              acceptTerms().catch(() => {});
              dispatch({ type: 'authSucceeded', ...result });
              return;
            }
          }
          dispatch({ type: 'guestReady' });
        },
        () => (alreadySignedIn() ? succeeded() : failed()),
      );
    }
    return () => {
      cancelled = true;
    };
  }, [step, provider, readAccount]);

  const submitEmail = useCallback(
    async (email: string) => {
      setBusy(true);
      setEmailError(null);
      try {
        await sendEmailCode(email);
        setResendAt(Date.now() + RESEND_WAIT_MS);
        // Android opens the code dialog in its own window, where the email field below keeps its
        // focus unseen by RN and takes the keyboard back on close: release it first.
        if (step === 'auth_otp_start' && Platform.OS === 'android') {
          Keyboard.dismiss();
        }
        dispatch({ type: 'emailSent', email });
      } catch {
        setEmailError(t('FLOW_EMAIL_SEND_FAILED'));
      } finally {
        setBusy(false);
      }
    },
    [step],
  );

  const resend = useCallback(async () => {
    setResending(true);
    try {
      await submitEmail(flow.email);
    } finally {
      setResending(false);
    }
  }, [submitEmail, flow.email]);

  const submitCode = useCallback(
    async (code: string) => {
      setBusy(true);
      setEmailError(null);
      try {
        await verifyEmailCode(flow.email, code);
      } catch (e) {
        setEmailError(
          authCode(e) === 'invalid_code'
            ? t('FLOW_CODE_INVALID')
            : t('FLOW_SIGN_IN_FAILED'),
        );
        setBusy(false);
        return;
      }
      setBusy(false);
      Keyboard.dismiss();
      // The code was right: "Confirming login..." until the profile is read.
      dispatch({ type: 'codeAccepted' });
      acceptTerms().catch(() => {});
      try {
        dispatch({ type: 'authSucceeded', ...(await welcome()) });
      } catch {
        dispatch({ type: 'authFailed', message: t('FLOW_SIGN_IN_FAILED') });
      }
    },
    [flow.email],
  );

  const back = useCallback(() => {
    // What is being saved can't be changed.
    if (saving.current) {
      return;
    }
    // Before the screen unmounts: on Android a focused field that goes away hands its focus, and
    // the open keyboard, to the engine's hidden EditText.
    Keyboard.dismiss();
    // These return to the avatar, where the session must stay. The others leave a sign-in:
    // cancelled while it runs, signed out once it is done (a guest, or an account to name).
    if (step !== 'avatar_customize' && step !== 'avatar_naming') {
      if (alreadySignedIn()) {
        signOut();
      } else {
        cancelSignIn();
      }
    }
    setEmailError(null);
    // Backing out of the avatar ends the session: the next one starts on the first look again.
    if (step === 'avatar_create') {
      setPreset(null);
    }
    dispatch({ type: 'back' });
  }, [step]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        // The first places come after the account is named: nothing to go back to, and `back` would
        // sign it out. Android puts the app away, as on Account Home.
        if (
          step === 'dcl_splash' ||
          step === 'account_home' ||
          step === 'ftue'
        ) {
          return false;
        }
        // A required update has nowhere to go back to.
        if (step === 'update_available') {
          return true;
        }
        // The customize step asks before discarding; its own listener runs next.
        if (step === 'avatar_customize') {
          return false;
        }
        back();
        return true;
      },
    );
    return () => subscription.remove();
  }, [step, back]);

  const gateChecked = useRef(false);
  const booted = useCallback(async () => {
    await whenInitialLinkRouted();
    // The version gate asks once per launch, before the account screens; LATER comes back here.
    if (!gateChecked.current) {
      gateChecked.current = true;
      const gate = await core()
        .versionGate()
        .catch(() => null);
      if (gate && gate.decision !== UpdateDecision.Proceed) {
        dispatch({
          type: 'updateGate',
          required: gate.decision === UpdateDecision.Required,
        });
        return;
      }
    }
    const preview = takePreviewLaunch();
    if (core().state().tag === 'SignedIn') {
      dispatch({ type: 'recovered', ...(await readAccount()) });
      return;
    }
    if (preview) {
      dispatch({ type: 'previewGuest' });
      return;
    }
    dispatch({ type: 'booted' });
  }, [readAccount]);
  const confirmAvatar = useCallback(
    () => dispatch({ type: 'avatarConfirmed' }),
    [],
  );
  // The presets load again after this, and NEXT works before they do: the discarded look can't stay.
  const discardEdit = useCallback(() => {
    if (beforeEdit.current) {
      applyLook(beforeEdit.current);
    }
    back();
  }, [back]);
  // As in 1.x, one save has the name and the look, edited or not, and the flow waits for it: the
  // world starts from the saved profile. Unlike 1.x, a failed save stays here to be tried again.
  const saveProfile = useCallback(async (name: string) => {
    if (saving.current) {
      return;
    }
    saving.current = true;
    setSavingProfile(true);
    setUnsavedName(null);
    try {
      await core().saveNewProfile(name);
      dispatch({ type: 'named', name });
    } catch {
      setUnsavedName(name);
    } finally {
      saving.current = false;
      setSavingProfile(false);
    }
  }, []);
  // The Account Home taps are the commit point: the terms are accepted and the OS asks for
  // notifications over the next screen, as the 1.x lobby did (Figma NOTIF_PROMPT).
  const commit = useCallback(() => {
    acceptTerms().catch(() => {});
    askNotificationPermission().catch(() => {});
  }, []);

  const connectionLost = (
    <Dialog
      visible={unread !== null}
      title={t('MODAL_CONNECTION_LOST_TITLE')}
      body={t('MODAL_CONNECTION_LOST_BODY')}
      buttons={[
        {
          label: t('MODAL_CONNECTION_LOST_PRIMARY'),
          loading: rereading,
          onPress: () => unread?.retry(),
        },
      ]}
      onRequestClose={() => {}}
    />
  );

  switch (step) {
    case 'dcl_splash':
      return (
        <>
          <DclSplash onDone={booted} />
          {connectionLost}
        </>
      );
    case 'update_available':
      return (
        <UpdateAvailable
          required={flow.updateRequired}
          onLater={() => {
            core().snoozeVersionGate();
            dispatch({ type: 'updateLater' });
          }}
        />
      );
    case 'account_home':
      return (
        <AccountHome
          onGuest={() => {
            commit();
            dispatch({ type: 'playAsGuest' });
          }}
          onSignIn={() => {
            commit();
            dispatch({ type: 'chooseSignIn' });
          }}
        />
      );
    case 'auth_home':
      return (
        <AuthHome
          error={flow.error}
          onProvider={next =>
            dispatch({ type: 'chooseProvider', provider: next })
          }
          onBack={back}
        />
      );
    case 'auth_otp_start':
    case 'auth_otp_entercode': {
      // The code is asked in a modal over the email screen, which stays where it is.
      const coding = step === 'auth_otp_entercode';
      return (
        <>
          <AuthOtpStart
            initial={flow.email}
            error={coding ? null : emailError}
            busy={busy && !coding}
            onSubmit={submitEmail}
            onBack={back}
          />
          <AuthOtpEntercode
            visible={coding}
            email={flow.email}
            error={coding ? emailError : null}
            busy={busy && !resending}
            onSubmit={submitCode}
            resendAt={resendAt}
            onResend={resend}
            onClose={back}
          />
        </>
      );
    }
    case 'auth_browser_open':
      return (
        <AuthBrowserOpen
          loading={returned}
          metaMask={provider === 'wallet' && hasNativeWallet()}
          onCancel={back}
        />
      );
    case 'auth_verify':
      return <AuthVerify />;
    case 'account_guest_create':
      return (
        <>
          <AccountGuestCreate />
          {connectionLost}
        </>
      );
    case 'comeback':
      return (
        <Comeback
          name={flow.name}
          onContinue={() => dispatch({ type: 'finish' })}
          onUseAnother={back}
        />
      );
    case 'avatar_create':
      return (
        <AvatarCreate
          selected={preset}
          onSelect={setPreset}
          onCustomize={() => {
            beforeEdit.current = core().avatarState() ?? null;
            dispatch({ type: 'customizeAvatar' });
          }}
          onContinue={confirmAvatar}
          onBack={back}
        />
      );
    case 'avatar_customize':
      return <AvatarCustomize onDone={confirmAvatar} onDiscard={discardEdit} />;
    case 'avatar_naming':
      return (
        <>
          <AvatarNaming
            tag={nameTag()}
            preview={<PreviewArea stage="naming" />}
            busy={savingProfile}
            onBack={back}
            onSubmit={saveProfile}
          />
          <Dialog
            visible={unsavedName !== null}
            title={t('FLOW_PROFILE_SAVE_FAILED')}
            body={t('FLOW_PROFILE_SAVE_FAILED_BODY')}
            buttons={[
              {
                label: t('COMMON_CANCEL'),
                tone: 'secondary',
                onPress: () => setUnsavedName(null),
              },
              {
                label: t('BACKPACK_TRY_AGAIN'),
                onPress: () => {
                  if (unsavedName !== null) {
                    saveProfile(unsavedName);
                  }
                },
              },
            ]}
            onRequestClose={() => setUnsavedName(null)}
          />
        </>
      );
    case 'ftue':
      return (
        <FtueStep
          username={flow.name}
          onJumpIn={onJumpIn}
          onFinish={() => dispatch({ type: 'finish' })}
        />
      );
    default:
      return null;
  }
}
