import { core } from '../core';
import { ClaimFailure, CoreError, RewardClaim } from '../core/native';

/** The core's codes for a failed step (`link_email_start` / `link_email_verify`). */
export type AddEmailError =
  | 'email_invalid'
  | 'review_account'
  | 'too_many_attempts'
  | 'email_send_failed'
  | 'invalid_code'
  | 'email_in_use'
  | 'link_failed';

/** `unavailable`: the campaign is off, finished or out of stock, so trying again cannot help. */
export type ClaimResult =
  | 'granted'
  | 'alreadyOwned'
  | 'unavailable'
  | 'network'
  | 'failed';

const UNAVAILABLE = [
  ClaimFailure.NotAvailable,
  ClaimFailure.OutOfStock,
  ClaimFailure.NothingGranted,
];

/** The campaign 1.x grants for adding an email; its art is `assets/claim-reward.webp`. */
export const REWARD_CAMPAIGN = 'MobilePet';

export interface AddEmailApi {
  /** A guest that has not added an email yet. */
  needsEmail(): Promise<boolean>;
  /** `null` once the code is on its way. */
  sendCode(email: string): Promise<AddEmailError | null>;
  /** `null` once the email is part of the account. */
  verify(email: string, code: string): Promise<AddEmailError | null>;
  claimReward(campaign: string): Promise<ClaimResult>;
}

const codeOf = (error: unknown, fallback: AddEmailError): AddEmailError =>
  error instanceof CoreError.SignIn
    ? (error.inner.code as AddEmailError)
    : fallback;

let check: { address: string | undefined; answer: Promise<boolean> } | null =
  null;

/** The upgrade check costs two thirdweb calls: one per signed-in account, until it adds an email. */
export function forgetEmailCheck(): void {
  check = null;
}

export const coreAddEmailApi: AddEmailApi = {
  needsEmail: () => {
    const address = core().address();
    if (!check || check.address !== address) {
      check = {
        address,
        answer: core()
          .guestNeedsEmail()
          .catch(() => false),
      };
    }
    return check.answer;
  },
  sendCode: email =>
    core()
      .linkEmailStart(email)
      .then(
        () => null,
        e => codeOf(e, 'email_send_failed'),
      ),
  verify: (email, code) =>
    core()
      .linkEmailVerify(email, code)
      .then(
        () => null,
        e => codeOf(e, 'link_failed'),
      ),
  claimReward: async campaign => {
    try {
      const result = await core().claimReward(campaign);
      if (RewardClaim.Granted.instanceOf(result)) {
        return 'granted';
      }
      if (RewardClaim.AlreadyOwned.instanceOf(result)) {
        return 'alreadyOwned';
      }
      const { reason } = result.inner;
      if (UNAVAILABLE.includes(reason)) {
        return 'unavailable';
      }
      return reason === ClaimFailure.Network ? 'network' : 'failed';
    } catch {
      return 'failed';
    }
  },
};
