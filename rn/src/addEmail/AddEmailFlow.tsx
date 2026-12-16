import { useEffect, useRef, useState } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';
import { ClaimDialog, Dialog, TextField } from '@dcl/ui-native';
import type { ClaimState } from '@dcl/ui-native';
import { trackClick, trackScreen } from '../analytics';
import { AuthOtpEntercode } from '../flow/AuthOtpEntercode';
import { isValidEmail } from '../flow/screens';
import { t } from '../i18n';
import { setOrientation } from '../platform/orientation';
import { AddEmailApi, coreAddEmailApi } from './api';
import type { AddEmailError } from './api';
import { closeAddEmail, emailLinked, useAddEmailOpen } from './store';

const reward = require('../assets/claim-reward.webp');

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
};

/** The flow over whatever screen opened it; portrait only, so a landscape world turns for it. */
export function AddEmailFlow({ api = coreAddEmailApi }: { api?: AddEmailApi }) {
  const open = useAddEmailOpen();
  useEffect(() => {
    const { width, height } = Dimensions.get('window');
    if (!open || width <= height) {
      return;
    }
    setOrientation('portrait');
    return () => setOrientation('landscape');
  }, [open]);
  return open ? (
    <AddEmailSteps key={open} api={api} onDone={closeAddEmail} />
  ) : null;
}

/** Email → code → "You're all set" → the reward. Cancel anywhere ends it with the guest as it was. */
export function AddEmailSteps({
  api,
  onDone,
  preview,
}: {
  api: AddEmailApi;
  onDone: () => void;
  preview?: AddEmailPreview;
}) {
  const [step, setStep] = useState<AddEmailStep>(preview?.step ?? 'email');
  const [email, setEmail] = useState(preview?.email ?? '');
  const [emailError, setEmailError] = useState(preview?.emailError);
  const [sending, setSending] = useState(false);
  // Refs, not state: a second tap in the same frame must already see the first one.
  const resending = useRef(false);
  const checking = useRef(false);
  const [codeError, setCodeError] = useState(preview?.codeError ?? null);
  const [verifying, setVerifying] = useState(preview?.verifying ?? false);
  const [resendAt, setResendAt] = useState(preview?.resendAt ?? 0);
  const [claim, setClaim] = useState<ClaimState>(preview?.claim ?? 'default');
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
      trackScreen('AUTH_SUCCESS', { login_type: 'fully_registered' });
      Keyboard.dismiss();
      emailLinked(address);
      setStep('done');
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
    setClaim('loading');
    const result = await api.claimReward();
    if (result === 'granted' || result === 'alreadyOwned') {
      if (result === 'alreadyOwned') {
        setClaimBody(t('REWARD_ALREADY_OWNED'));
      }
      setClaim('claimed');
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
  const toReward = () => setStep('claim');

  return (
    <>
      <Dialog
        visible={step === 'email'}
        form
        title={t('ADD_EMAIL_TITLE')}
        onRequestClose={onDone}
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
          autoFocus={!preview || !!preview.focus}
          error={emailError}
          reserveHint
        />
      </Dialog>
      <AuthOtpEntercode
        visible={step === 'code'}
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
        visible={step === 'sendFailed'}
        icon="alert"
        title={t('ADD_EMAIL_ERROR_TITLE')}
        body={t('ADD_EMAIL_ERROR_BODY')}
        onRequestClose={backToEmail}
        buttons={[{ label: t('SETTINGS_OK'), onPress: backToEmail }]}
      />
      <Dialog
        visible={step === 'inUse'}
        icon="alert"
        title={t('ADD_EMAIL_IN_USE_TITLE')}
        body={t('ADD_EMAIL_IN_USE_BODY')}
        onRequestClose={backToEmail}
        buttons={[{ label: t('SETTINGS_OK'), onPress: backToEmail }]}
      />
      <Dialog
        visible={step === 'done'}
        title={t('ADD_EMAIL_DONE_TITLE')}
        body={t('ADD_EMAIL_DONE_BODY')}
        onRequestClose={toReward}
        buttons={[{ label: t('ADD_EMAIL_GOT_IT'), onPress: toReward }]}
      />
      <ClaimDialog
        visible={step === 'claim'}
        state={claim}
        title={t('ADD_EMAIL_DONE_TITLE')}
        body={claimBody}
        reward={reward}
        buttonLabel={t(
          claim === 'default'
            ? 'REWARD_CLAIM'
            : claim === 'loading'
            ? 'REWARD_CLAIMING'
            : 'REWARD_CLAIMED',
        )}
        continueLabel={t('REWARD_TAP_TO_CONTINUE')}
        onClaim={() => {
          claimReward();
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
