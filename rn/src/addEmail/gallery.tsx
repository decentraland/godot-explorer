import { StyleSheet, View } from 'react-native';
import { getPreview, registerPreview } from '../gallery/registry';
import { behindSheet } from '../discover/SheetShell';
import { ID } from '../discover/galleryIds';
import { t } from '../i18n';
import { AddEmailPreview, AddEmailSteps } from './AddEmailFlow';
import { REWARD_CAMPAIGN } from './api';
import type { AddEmailApi } from './api';

const noop = () => {};

/** Answers at once, so the steps can be walked in the gallery: `123456` is the right code. */
const api: AddEmailApi = {
  needsEmail: async () => true,
  sendCode: async () => null,
  verify: async (_email, code) => (code === '123456' ? null : 'invalid_code'),
  claimReward: async () => 'granted',
};

const EMAIL = 'name@email.com';
const CODE = '123456';
// Far enough ahead that the capture shows the countdown's first seconds.
const resending = () => Date.now() + 2 * 60 * 1000;

/** Every step over the guest's Discover, blurred as the app blurs what the flow covers and as the
 * Figma frames draw it (the in-world Settings also turns to portrait with Discover behind). */
function add(
  id: string,
  title: string,
  preview: () => AddEmailPreview,
  reward: string | null = REWARD_CAMPAIGN,
) {
  registerPreview(id, {
    title: `Add email: ${title}`,
    orientation: 'portrait',
    settleMs: 1500,
    notes: 'Figma DCl-RL-Discover, HI-FI, section "Guest user".',
    render: state => (
      <>
        <View style={[StyleSheet.absoluteFill, behindSheet]}>
          {getPreview(ID[363])?.render(state)}
        </View>
        <AddEmailSteps
          api={api}
          reward={reward}
          onDone={noop}
          preview={preview()}
        />
      </>
    ),
  });
}

add('extra/add-email__upgrade-otp-start__2492-49465', 'email, empty', () => ({
  step: 'email',
}));
add(
  'extra/add-email__upgrade-otp-start-focus__2492-49590',
  'email, focused',
  () => ({
    step: 'email',
    email: EMAIL,
    focus: true,
  }),
);
add('extra/add-email__upgrade-otp-submit__2492-49715', 'email, valid', () => ({
  step: 'email',
  email: EMAIL,
}));
add(
  'extra/add-email__upgrade-otp-emailinvalid__2492-50592',
  'email, invalid format',
  () => ({ step: 'email', email: EMAIL, emailError: t('FLOW_EMAIL_INVALID') }),
);
add(
  'extra/add-email__email-too-many-attempts',
  'email, too many attempts',
  () => ({
    step: 'email',
    email: EMAIL,
    emailError: t('ADD_EMAIL_TOO_MANY_ATTEMPTS'),
  }),
);
add('extra/add-email__send-failed', 'the code could not be sent', () => ({
  step: 'sendFailed',
  email: EMAIL,
}));
add(
  'extra/add-email__upgrade-otp-entercode__2492-49840',
  'code, resend waiting',
  () => ({ step: 'code', email: EMAIL, resendAt: resending() }),
);
add(
  'extra/add-email__upgrade-otp-entercode-resend__2492-49965',
  'code, resend on',
  () => ({ step: 'code', email: EMAIL }),
);
add(
  'extra/add-email__upgrade-otp-entercode-paste__2492-50090',
  'code, typing (the paste menu is the OS)',
  () => ({ step: 'code', email: EMAIL, code: '12', resendAt: resending() }),
);
add(
  'extra/add-email__upgrade-otp-verify__2492-50222',
  'code, verifying',
  () => ({
    step: 'code',
    email: EMAIL,
    code: CODE,
    verifying: true,
  }),
);
add(
  'extra/add-email__upgrade-otp-error__2492-50347',
  'code, wrong code',
  () => ({
    step: 'code',
    email: EMAIL,
    code: CODE,
    codeError: t('FLOW_CODE_INVALID'),
  }),
);
add('extra/add-email__code-failed', 'code, server failure', () => ({
  step: 'code',
  email: EMAIL,
  code: CODE,
  codeError: t('ADD_EMAIL_FAILED_RETRY'),
}));
add(
  'extra/add-email__upgrade-otp-emailbusy__2492-49441',
  'email in use',
  () => ({
    step: 'inUse',
    email: EMAIL,
  }),
);
add(
  'extra/add-email__account-upgrade-success__2492-50472',
  'you are all set (no reward to grant)',
  () => ({ step: 'done', email: EMAIL }),
  null,
);
add('extra/add-email__reward', 'reward, to claim', () => ({ step: 'claim' }));
add('extra/add-email__reward-claiming', 'reward, claiming', () => ({
  step: 'claim',
  claim: 'loading',
}));
add('extra/add-email__reward-claimed', 'reward, claimed', () => ({
  step: 'claim',
  claim: 'claimed',
}));
add('extra/add-email__reward-owned', 'reward, already owned', () => ({
  step: 'claim',
  claim: 'claimed',
  claimBody: t('REWARD_ALREADY_OWNED'),
}));
add('extra/add-email__reward-offline', 'reward, connection failed', () => ({
  step: 'claim',
  claimBody: t('REWARD_FAILED_CONNECTION'),
}));
add(
  'extra/add-email__reward-unavailable',
  'reward, no longer available',
  () => ({
    step: 'claim',
    claimBody: t('REWARD_UNAVAILABLE'),
    unavailable: true,
  }),
);
add('extra/add-email__reward-failed', 'reward, claim failed', () => ({
  step: 'claim',
  claimBody: t('REWARD_FAILED'),
}));
