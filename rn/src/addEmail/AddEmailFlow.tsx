import { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  Platform,
  TextInput,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { ClaimDialog, Dialog, TextField } from '@dcl/ui-native';
import type { ClaimState } from '@dcl/ui-native';
import { trackClick, trackScreen } from '../analytics';
import { core } from '../core';
import { Control } from '../core/native';
import { DiscoverScreen } from '../discover/DiscoverScreen';
import { behindSheet } from '../discover/SheetShell';
import { AuthOtpEntercode } from '../flow/AuthOtpEntercode';
import { isValidEmail } from '../flow/screens';
import { t } from '../i18n';
import { setOrientation } from '../platform/orientation';
import { AddEmailApi, coreAddEmailApi, REWARD_CAMPAIGN } from './api';
import type { AddEmailError } from './api';
import { closeAddEmail, emailLinked, useAddEmailOpen } from './store';
import type { AddEmailSource } from './store';

const rewardArt = require('../assets/claim-reward.webp');

/** Figma: the resend link turns on 2 minutes after each code. */
const RESEND_WAIT_MS = 2 * 60 * 1000;

export type AddEmailStep =
  | 'email'
  | 'code'
  | 'sendFailed'
  | 'inUse'
  | 'done'
  | 'claim';

/** Where a gallery preview starts. */
export type AddEmailPreview = {
  step: AddEmailStep;
  email?: string;
  /** The email field starts focused. */
  focus?: boolean;
  code?: string;
  emailError?: string;
  codeError?: string;
  verifying?: boolean;
  resendAt?: number;
  claim?: ClaimState;
  claimBody?: string;
  unavailable?: boolean;
};

const noop = () => {};

/** Android takes the field's focus request only once the dialog's window has focus. */
const KEYBOARD_TRIES = 4;
const KEYBOARD_RETRY_MS = 300;
/** If a closing Modal never reports its dismissal, the flow ends anyway after this. */
const DISMISS_FALLBACK_MS = 900;
const REFOCUS_GAP_MS = 80;

/**
 * The flow over the screen that opened it. It is portrait only: from the in-world Settings the phone
 * turns to portrait with Discover behind it, as the frames draw it, and back when it ends.
 */
export function AddEmailFlow({ api = coreAddEmailApi }: { api?: AddEmailApi }) {
  const open = useAddEmailOpen();
  const overWorld = open?.landscape ?? false;
  const { width, height } = useWindowDimensions();
  // The email field takes the keyboard on mount: not while the phone is still turning.
  const turned = !overWorld || height > width;
  // A sign-out unmounts the host: the next account must not find the flow open.
  useEffect(() => closeAddEmail, []);
  useEffect(() => {
    if (!overWorld) {
      return;
    }
    setOrientation('portrait');
    // Discover hides the whole world: the engine stops drawing it meanwhile.
    core().control(new Control.WorldCovered({ covered: true }));
    return () => {
      core().control(new Control.WorldCovered({ covered: false }));
      setOrientation('landscape');
    };
  }, [overWorld]);
  if (!open) {
    return null;
  }
  return (
    <>
      {overWorld && (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, behindSheet]}
        >
          <DiscoverScreen backdrop onJumpIn={noop} />
        </View>
      )}
      <AddEmailSteps
        key={open.id}
        api={api}
        reward={REWARD_CAMPAIGN}
        source={open.source}
        held={!turned}
        turnsBack={overWorld}
        onDone={closeAddEmail}
      />
    </>
  );
}

/**
 * Email → code → the reward, which is the success screen as in 1.x; without a `reward` campaign,
 * "You're all set" is. Cancel anywhere ends it with the guest as it was.
 */
export function AddEmailSteps({
  api,
  reward,
  source,
  onDone: onClosed,
  preview,
  held = false,
  turnsBack = false,
}: {
  api: AddEmailApi;
  reward: string | null;
  source?: AddEmailSource;
  onDone: () => void;
  /** The email dialog waits (the phone is turning to portrait). */
  held?: boolean;
  /** Closing turns the phone back to landscape (opened over the world). */
  turnsBack?: boolean;
  preview?: AddEmailPreview;
}) {
  const [step, setStep] = useState<AddEmailStep>(preview?.step ?? 'email');
  const [closing, setClosing] = useState(false);
  const shown = step !== 'email' || !held;
  // Over the world on iOS the turn back to landscape would rotate a card that is still fading out:
  // the dialog goes first and the flow closes once its Modal has dismissed (or, if that never
  // reports, after a short while).
  const onDone = () => {
    if (turnsBack && Platform.OS === 'ios' && shown) {
      setClosing(true);
    } else {
      onClosed();
    }
  };
  const dismissed = () => {
    if (closing) {
      onClosed();
    }
  };
  useEffect(() => {
    if (!closing) {
      return;
    }
    const timer = setTimeout(onClosed, DISMISS_FALLBACK_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closing]);
  const [email, setEmail] = useState(preview?.email ?? '');
  const [emailError, setEmailError] = useState(preview?.emailError);
  const [sending, setSending] = useState(false);
  // Refs, not state: a second tap in the same frame must already see the first one.
  const resending = useRef(false);
  const checking = useRef(false);
  const emailInput = useRef<TextInput>(null);
  const keyboardTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(keyboardTimer.current), []);
  const raiseKeyboard = (attempt: number) => {
    if (attempt === KEYBOARD_TRIES || Keyboard.isVisible()) {
      return;
    }
    const input = emailInput.current;
    // A focus that already happened is no focus change for the keyboard: release it first.
    if (attempt > 0) {
      input?.blur();
    }
    keyboardTimer.current = setTimeout(
      () => {
        input?.focus();
        keyboardTimer.current = setTimeout(
          () => raiseKeyboard(attempt + 1),
          KEYBOARD_RETRY_MS,
        );
      },
      attempt > 0 ? REFOCUS_GAP_MS : 0,
    );
  };
  const [codeError, setCodeError] = useState(preview?.codeError ?? null);
  const [verifying, setVerifying] = useState(preview?.verifying ?? false);
  const [resendAt, setResendAt] = useState(preview?.resendAt ?? 0);
  const [claim, setClaim] = useState<ClaimState>(preview?.claim ?? 'default');
  // Nothing left to claim: the button only closes.
  const [unavailable, setUnavailable] = useState(preview?.unavailable ?? false);
  const [claimBody, setClaimBody] = useState(
    preview?.claimBody ?? t('REWARD_BODY'),
  );

  useEffect(() => {
    if (preview) {
      return;
    }
    if (step === 'email') {
      trackScreen('UPGRADE_OTP_START');
    } else if (step === 'code') {
      trackScreen('UPGRADE_OTP_ENTERCODE');
    } else if (step === 'claim') {
      trackScreen('ACCOUNT_UPGRADE_REWARD_SHOW', { method: 'otp' });
    }
  }, [step, preview]);

  const address = email.trim();
  const invalidEmail = () => {
    setEmailError(t('FLOW_EMAIL_INVALID'));
    trackScreen('UPGRADE_OTP_EMAIL_INVALID');
  };

  const submitEmail = async () => {
    if (!isValidEmail(address)) {
      invalidEmail();
      return;
    }
    trackScreen('UPGRADE_OTP_SUBMIT');
    setEmailError(undefined);
    setSending(true);
    const error = await api.sendCode(address);
    setSending(false);
    if (error === 'email_invalid') {
      invalidEmail();
    } else if (error === 'review_account') {
      setEmailError(t('ADD_EMAIL_REVIEW_ACCOUNT'));
    } else if (error === 'too_many_attempts') {
      setEmailError(t('ADD_EMAIL_TOO_MANY_ATTEMPTS'));
    } else if (error) {
      setStep('sendFailed');
    } else {
      setResendAt(Date.now() + RESEND_WAIT_MS);
      setCodeError(null);
      // Android opens the code dialog in its own window, where the email field keeps its focus
      // unseen by RN and takes the keyboard back on close: release it first.
      if (Platform.OS === 'android') {
        Keyboard.dismiss();
      }
      setStep('code');
    }
  };

  const resend = async () => {
    if (resending.current) {
      return;
    }
    trackClick('RESEND_OTP', 'UPGRADE_OTP_ENTERCODE');
    setCodeError(null);
    resending.current = true;
    const error = await api.sendCode(address);
    resending.current = false;
    if (error) {
      setCodeError(
        error === 'too_many_attempts'
          ? t('ADD_EMAIL_TOO_MANY_ATTEMPTS')
          : t('ADD_EMAIL_FAILED_RETRY'),
      );
    } else {
      setResendAt(Date.now() + RESEND_WAIT_MS);
    }
  };

  const submitCode = async (code: string) => {
    if (checking.current) {
      return;
    }
    trackScreen('UPGRADE_OTP_VERIFY');
    setCodeError(null);
    setVerifying(true);
    checking.current = true;
    const error = await api.verify(address, code);
    checking.current = false;
    setVerifying(false);
    if (!error) {
      trackScreen('ACCOUNT_UPGRADE_SUCCESS', { method: 'otp' });
      trackScreen('AUTH_SUCCESS', {
        login_type: 'fully_registered',
        ...(source && { source }),
      });
      Keyboard.dismiss();
      emailLinked(address);
      setStep(reward ? 'claim' : 'done');
    } else if (error === 'email_in_use') {
      trackScreen('UPGRADE_OTP_EMAIL_BUSY');
      Keyboard.dismiss();
      setStep('inUse');
    } else {
      trackScreen('UPGRADE_OTP_CODE_INVALID');
      setCodeError(codeMessage(error));
    }
  };

  const claimReward = async () => {
    if (!reward) {
      return;
    }
    setClaim('loading');
    const result = await api.claimReward(reward);
    if (result === 'granted' || result === 'alreadyOwned') {
      if (result === 'alreadyOwned') {
        setClaimBody(t('REWARD_ALREADY_OWNED'));
      }
      setClaim('claimed');
    } else if (result === 'unavailable') {
      setClaimBody(t('REWARD_UNAVAILABLE'));
      setUnavailable(true);
      setClaim('default');
    } else {
      setClaimBody(
        t(result === 'network' ? 'REWARD_FAILED_CONNECTION' : 'REWARD_FAILED'),
      );
      setClaim('default');
    }
  };

  const backToEmail = () => {
    setEmailError(undefined);
    setStep('email');
  };

  return (
    <>
      <Dialog
        visible={step === 'email' && !held && !closing}
        onDismiss={dismissed}
        form
        autoKeyboard
        title={t(
          source === 'login_streak'
            ? 'ADD_EMAIL_TITLE_STREAK'
            : 'ADD_EMAIL_TITLE',
        )}
        onRequestClose={onDone}
        // `autoFocus` inside a Modal takes the field before the dialog's window is ready: iOS then
        // reports zero-height keyboard frames and Android marks it focused without raising the
        // keyboard. The field takes the focus once the dialog has shown; Android asks again until up.
        onShow={() => {
          if (preview && !preview.focus) {
            return;
          }
          if (Platform.OS === 'ios') {
            emailInput.current?.focus();
          } else if (Platform.OS === 'android') {
            raiseKeyboard(0);
          }
        }}
        buttons={[
          { label: t('COMMON_CANCEL'), tone: 'secondary', onPress: onDone },
          {
            label: t('ADD_EMAIL_ADD'),
            disabled: address === '' || sending,
            onPress: () => {
              submitEmail();
            },
          },
        ]}
      >
        <TextField
          label={t('SETTINGS_EMAIL')}
          value={email}
          onChangeText={text => {
            setEmail(text);
            setEmailError(undefined);
          }}
          onClear={() => setEmail('')}
          placeholder={t('FLOW_EMAIL_PLACEHOLDER')}
          keyboardType="email-address"
          autoCapitalize="none"
          inputRef={emailInput}
          autoFocus={Platform.OS === 'web' && (!preview || !!preview.focus)}
          error={emailError}
          reserveHint
        />
      </Dialog>
      <AuthOtpEntercode
        visible={step === 'code' && !closing}
        onDismiss={dismissed}
        email={address}
        error={codeError}
        busy={verifying}
        onSubmit={code => {
          submitCode(code);
        }}
        onResend={() => {
          resend();
        }}
        onClose={onDone}
        initialCode={preview?.code}
        resendAt={resendAt}
      />
      <Dialog
        visible={step === 'sendFailed' && !closing}
        onDismiss={dismissed}
        icon="alert"
        title={t('ADD_EMAIL_ERROR_TITLE')}
        body={t('ADD_EMAIL_ERROR_BODY')}
        onRequestClose={backToEmail}
        buttons={[{ label: t('SETTINGS_OK'), onPress: backToEmail }]}
      />
      <Dialog
        visible={step === 'inUse' && !closing}
        onDismiss={dismissed}
        icon="alert"
        title={t('ADD_EMAIL_IN_USE_TITLE')}
        body={t('ADD_EMAIL_IN_USE_BODY')}
        onRequestClose={backToEmail}
        buttons={[{ label: t('SETTINGS_OK'), onPress: backToEmail }]}
      />
      <Dialog
        visible={step === 'done' && !closing}
        onDismiss={dismissed}
        title={t('ADD_EMAIL_DONE_TITLE')}
        body={t('ADD_EMAIL_DONE_BODY')}
        onRequestClose={onDone}
        buttons={[{ label: t('ADD_EMAIL_GOT_IT'), onPress: onDone }]}
      />
      <ClaimDialog
        visible={step === 'claim' && !closing}
        onDismiss={dismissed}
        state={claim}
        title={t('ADD_EMAIL_DONE_TITLE')}
        body={claimBody}
        reward={rewardArt}
        buttonLabel={
          unavailable
            ? t('SETTINGS_OK')
            : t(
                claim === 'default'
                  ? 'REWARD_CLAIM'
                  : claim === 'loading'
                  ? 'REWARD_CLAIMING'
                  : 'REWARD_CLAIMED',
              )
        }
        continueLabel={t('REWARD_TAP_TO_CONTINUE')}
        onClaim={() => {
          if (unavailable) {
            onDone();
          } else {
            claimReward();
          }
        }}
        onRequestClose={() => {
          if (claim !== 'loading') {
            onDone();
          }
        }}
      />
    </>
  );
}

function codeMessage(error: AddEmailError): string {
  if (error === 'invalid_code') {
    return t('FLOW_CODE_INVALID');
  }
  return error === 'too_many_attempts'
    ? t('ADD_EMAIL_TOO_MANY_ATTEMPTS')
    : t('ADD_EMAIL_FAILED_RETRY');
}
