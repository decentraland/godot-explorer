import { NativeModules } from 'react-native';
import { core } from '../core';
import { onCoreEvents } from '../core/events';
import { CoreError } from '../core/native';

export type AuthResult = { hasProfile: boolean; name: string };

/** The stable `auth_error` code behind a failed core call, if it carried one. */
export function authCode(error: unknown): string | undefined {
  if (error instanceof CoreError.SignIn) {
    return error.inner.code;
  }
  return undefined;
}

/**
 * The core refuses to begin a sign-in once one is done; callers move on instead of failing. Any
 * state past signing in counts: the avatar screens hold the preview, not plain `SignedIn`.
 */
export const alreadySignedIn = () => {
  const { tag } = core().state();
  return tag !== 'Booting' && tag !== 'SignedOut' && tag !== 'SigningIn';
};

export const startGuest = () => core().signInGuest();

export const sendEmailCode = (email: string) => core().signInEmailStart(email);

export const verifyEmailCode = (email: string, code: string) =>
  core().signInEmailVerify(email, code);

/**
 * Google, Apple and external wallets: the core asks the shell to open the page (see
 * `startLinkHandling`). `wallet_connect` opens the page straight on its wallet list, as 1.x does.
 */
export const startBrowserSignIn = (
  provider: 'google' | 'apple' | 'wallet_connect',
) => core().signInBrowser(provider);

type WalletConnect = {
  signIn(message: string): Promise<{ address: string; signature: string }>;
  cancel(): void;
};

/** Android's MetaMask over WalletConnect, as 1.x: absent on iOS and without the engine. */
const walletConnect = () =>
  (NativeModules.DclWalletConnect ?? undefined) as WalletConnect | undefined;

export const hasNativeWallet = () => walletConnect() !== undefined;

/** MetaMask signs the core's message in its app, with no web page; the core keeps the key. */
export async function signInWithMetaMask(): Promise<void> {
  const message = core().signInWalletBegin();
  const { address, signature } = await walletConnect()!.signIn(message);
  core().signInWalletComplete(address, signature);
}

export const cancelSignIn = () => {
  walletConnect()?.cancel();
  core().cancelSignIn();
};
export const signOut = () => core().signOut();

/** Resolves once the app state says the user is signed in, rejects when a step fails. */
export function whenSignedIn(): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      off();
      fn();
    };
    const off = onCoreEvents({
      stateChanged: state => state.tag === 'SignedIn' && done(resolve),
      authError: code => done(() => reject(new Error(code))),
    });
    if (core().state().tag === 'SignedIn') {
      done(resolve);
    }
  });
}

/** Who just signed in: a profile with a name means a returning account (welcome back). */
export async function welcome(): Promise<AuthResult> {
  const profile = await core().profile(undefined);
  const name = profile.name.trim();
  return { hasProfile: name.length > 0, name };
}

/** Records the acceptance and lets analytics start (nothing is sent before this). Idempotent on
 * the core side, so it is safe to call from every commit point (guest, sign-in). */
export async function acceptTerms(): Promise<void> {
  core().acceptTerms(core().termsVersion());
  await core().setAnalyticsConsent(true);
}

/** The `#1234` after a name: the last four characters of the address. */
export const nameTag = () => (core().address() ?? '').slice(-4);
