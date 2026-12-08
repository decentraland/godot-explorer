/** Entry flow mirroring the 1.x lobby, portrait only: naming leads to the FTUE, which ends it. */
export type Step =
  | 'dcl_splash'
  | 'update_available'
  | 'account_home'
  | 'auth_home'
  | 'auth_browser_open'
  | 'auth_otp_start'
  | 'auth_otp_entercode'
  | 'auth_verify'
  | 'account_guest_create'
  | 'comeback'
  | 'avatar_create'
  | 'avatar_customize'
  | 'avatar_naming'
  | 'ftue'
  | 'done';

export type Provider = 'google' | 'apple' | 'email' | 'wallet' | 'metamask';

export type FlowState = {
  step: Step;
  guest: boolean;
  /** Launched by a preview link with no account: the guest login runs silently and skips the avatar. */
  preview: boolean;
  provider: Provider | null;
  email: string;
  name: string;
  error: string | null;
  /** The version gate's verdict on `update_available`: no LATER when required. */
  updateRequired: boolean;
  /** The look was finished in the editor: back from the name returns there, not to the presets,
   * which would apply the preset over it. */
  customized: boolean;
};

export type FlowAction =
  | { type: 'booted' }
  | { type: 'updateGate'; required: boolean }
  | { type: 'updateLater' }
  | { type: 'recovered'; hasProfile: boolean; name: string }
  | { type: 'playAsGuest' }
  | { type: 'previewGuest' }
  | { type: 'guestReady' }
  | { type: 'chooseSignIn' }
  | { type: 'chooseProvider'; provider: Provider }
  | { type: 'emailSent'; email: string }
  | { type: 'codeAccepted' }
  | { type: 'authSucceeded'; hasProfile: boolean; name: string }
  | { type: 'authFailed'; message: string }
  | { type: 'customizeAvatar' }
  | { type: 'avatarConfirmed' }
  | { type: 'named'; name: string }
  | { type: 'finish' }
  | { type: 'back' };

export const initialFlow: FlowState = {
  step: 'dcl_splash',
  guest: false,
  preview: false,
  provider: null,
  email: '',
  name: '',
  error: null,
  updateRequired: false,
  customized: false,
};

const go = (
  state: FlowState,
  step: Step,
  patch: Partial<FlowState> = {},
): FlowState => ({
  ...state,
  error: null,
  ...patch,
  step,
});

export function reduceFlow(state: FlowState, action: FlowAction): FlowState {
  switch (action.type) {
    case 'booted':
      return state.step === 'dcl_splash' ? go(state, 'account_home') : state;
    case 'updateGate':
      return state.step === 'dcl_splash'
        ? go(state, 'update_available', { updateRequired: action.required })
        : state;
    case 'updateLater':
      return state.step === 'update_available' && !state.updateRequired
        ? go(state, 'dcl_splash')
        : state;
    case 'recovered':
      // A restored account that already has a name goes straight into the app, as the lobby did.
      if (state.step !== 'dcl_splash') {
        return state;
      }
      return action.hasProfile
        ? go(state, 'done', { name: action.name })
        : go(state, 'avatar_create');
    case 'playAsGuest':
      return go(state, 'account_guest_create', { guest: true, provider: null });
    case 'previewGuest':
      return state.step === 'dcl_splash'
        ? go(state, 'account_guest_create', { guest: true, preview: true })
        : state;
    case 'guestReady':
      if (state.step !== 'account_guest_create') {
        return state;
      }
      return go(state, state.preview ? 'done' : 'avatar_create');
    case 'chooseSignIn':
      return go(state, 'auth_home', { guest: false });
    case 'chooseProvider':
      return action.provider === 'email'
        ? go(state, 'auth_otp_start', { provider: action.provider })
        : go(state, 'auth_browser_open', { provider: action.provider });
    case 'emailSent':
      return state.step === 'auth_otp_start'
        ? go(state, 'auth_otp_entercode', { email: action.email })
        : state;
    case 'codeAccepted':
      return state.step === 'auth_otp_entercode'
        ? go(state, 'auth_verify')
        : state;
    case 'authSucceeded':
      // Also from the guest wait: a session the core still held makes the guest tap a sign-in.
      if (
        state.step !== 'auth_browser_open' &&
        state.step !== 'auth_verify' &&
        state.step !== 'account_guest_create'
      ) {
        return state;
      }
      return action.hasProfile
        ? go(state, 'comeback', { name: action.name })
        : go(state, 'avatar_create');
    case 'authFailed':
      if (state.step === 'account_guest_create') {
        // Back to Account Home to try again; a preview that could not sign in is no longer honoured.
        return go(state, 'account_home', { guest: false, preview: false });
      }
      return state.step === 'auth_browser_open' ||
        state.step === 'auth_verify' ||
        state.step === 'auth_otp_start'
        ? go(state, 'auth_home', { error: action.message })
        : state;
    case 'customizeAvatar':
      return go(state, 'avatar_customize');
    case 'avatarConfirmed':
      return go(state, 'avatar_naming', {
        customized: state.step === 'avatar_customize',
      });
    case 'named':
      return go(state, 'ftue', { name: action.name });
    case 'finish':
      return go(state, 'done');
    case 'back':
      return back(state);
  }
}

function back(state: FlowState): FlowState {
  switch (state.step) {
    case 'auth_home':
      return go(state, 'account_home');
    case 'auth_browser_open':
    case 'auth_otp_start':
      return go(state, 'auth_home');
    case 'auth_otp_entercode':
    case 'auth_verify':
      return go(state, 'auth_otp_start');
    case 'account_guest_create':
      return go(state, 'account_home', { guest: false, preview: false });
    case 'avatar_create':
      return go(state, state.guest ? 'account_home' : 'auth_home', {
        guest: false,
      });
    case 'comeback':
      return go(state, 'auth_home');
    case 'avatar_customize':
      return go(state, 'avatar_create');
    case 'avatar_naming':
      return go(state, state.customized ? 'avatar_customize' : 'avatar_create');
    default:
      return state;
  }
}

/** Steps where the Godot avatar preview is on screen. */
export const PREVIEW_STEPS: readonly Step[] = [
  'avatar_create',
  'avatar_customize',
  'avatar_naming',
  'comeback',
];

/** Name rule from the lobby's field: letters (any script, accents included), digits and inner
 * spaces, 15 characters at most. `\p{M}` admits accents typed as a separate combining mark. */
export const NAME_MAX = 15;
export const NAME_PATTERN = /^[\p{L}\p{M}\p{N}]+( +[\p{L}\p{M}\p{N}]+)*$/u;

export const isValidName = (name: string) =>
  name.length <= NAME_MAX && NAME_PATTERN.test(name);
