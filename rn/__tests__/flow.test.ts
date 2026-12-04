import {
  FlowAction,
  FlowState,
  initialFlow,
  isValidName,
  reduceFlow,
} from '../src/flow/flowMachine';

const run = (actions: FlowAction[], from: FlowState = initialFlow) =>
  actions.reduce(reduceFlow, from);

describe('entry flow', () => {
  it('the version gate shows Update available; LATER resumes the boot, a required one has no LATER', () => {
    const soft = run([{ type: 'updateGate', required: false }]);
    expect(soft.step).toBe('update_available');
    expect(reduceFlow(soft, { type: 'updateLater' }).step).toBe('dcl_splash');
    const hard = run([{ type: 'updateGate', required: true }]);
    expect(reduceFlow(hard, { type: 'updateLater' })).toBe(hard);
    const account = run([{ type: 'booted' }]);
    expect(reduceFlow(account, { type: 'updateGate', required: true })).toBe(
      account,
    );
  });

  it('goes splash → account', () => {
    expect(run([{ type: 'booted' }]).step).toBe('account_home');
  });

  it('a restored account with a name goes straight in, one without builds an avatar', () => {
    const named = run([{ type: 'recovered', hasProfile: true, name: 'Ana' }]);
    expect(named.step).toBe('done');
    expect(named.name).toBe('Ana');
    expect(run([{ type: 'recovered', hasProfile: false, name: '' }]).step).toBe(
      'avatar_create',
    );
    expect(
      reduceFlow(run([{ type: 'booted' }]), {
        type: 'recovered',
        hasProfile: true,
        name: 'x',
      }).step,
    ).toBe('account_home');
  });

  it('guest path names the avatar and ends in the app', () => {
    const state = run([
      { type: 'booted' },
      { type: 'playAsGuest' },
      { type: 'guestReady' },
      { type: 'customizeAvatar' },
      { type: 'avatarConfirmed' },
    ]);
    expect(state.step).toBe('avatar_naming');
    expect(state.guest).toBe(true);
    const named = run([{ type: 'named', name: 'Zara Skyforge' }], state);
    expect(named.step).toBe('ftue');
    expect(run([{ type: 'finish' }], named).step).toBe('done');
  });

  it('new account goes through avatar and naming', () => {
    const state = run([
      { type: 'booted' },
      { type: 'chooseSignIn' },
      { type: 'chooseProvider', provider: 'google' },
      { type: 'authSucceeded', hasProfile: false, name: '' },
    ]);
    expect(state.step).toBe('avatar_create');
    const named = run(
      [{ type: 'avatarConfirmed' }, { type: 'named', name: 'Mateo' }],
      state,
    );
    expect(named.step).toBe('ftue');
    expect(named.name).toBe('Mateo');
  });

  it('back from the name returns to the editor when the look was finished there, keeping it', () => {
    const avatar = run([
      { type: 'booted' },
      { type: 'playAsGuest' },
      { type: 'guestReady' },
    ]);
    const edited = run(
      [{ type: 'customizeAvatar' }, { type: 'avatarConfirmed' }],
      avatar,
    );
    const backInEditor = reduceFlow(edited, { type: 'back' });
    expect(backInEditor.step).toBe('avatar_customize');
    expect(run([{ type: 'avatarConfirmed' }], backInEditor).step).toBe(
      'avatar_naming',
    );
    // Discarding in the editor goes back to the presets, and a preset taken as is names from there.
    const discarded = reduceFlow(backInEditor, { type: 'back' });
    expect(discarded.step).toBe('avatar_create');
    const preset = run([{ type: 'avatarConfirmed' }], discarded);
    expect(reduceFlow(preset, { type: 'back' }).step).toBe('avatar_create');
    expect(
      reduceFlow(run([{ type: 'avatarConfirmed' }], avatar), { type: 'back' })
        .step,
    ).toBe('avatar_create');
  });

  it('a preview launch with no account signs in as a guest and skips the avatar', () => {
    const waiting = run([{ type: 'previewGuest' }]);
    expect(waiting).toMatchObject({
      step: 'account_guest_create',
      guest: true,
      preview: true,
    });
    expect(run([{ type: 'guestReady' }], waiting).step).toBe('done');
  });

  it('a preview guest login that fails falls back to the normal flow', () => {
    const waiting = run([{ type: 'previewGuest' }]);
    const failed = run([{ type: 'authFailed', message: 'x' }], waiting);
    expect(failed).toMatchObject({
      step: 'account_home',
      guest: false,
      preview: false,
    });
    expect(
      run([{ type: 'playAsGuest' }, { type: 'guestReady' }], failed).step,
    ).toBe('avatar_create');
  });

  it('previewGuest only applies from the splash', () => {
    const state = run([{ type: 'booted' }]);
    expect(reduceFlow(state, { type: 'previewGuest' })).toBe(state);
  });

  it('returning account sees welcome back with its name', () => {
    const state = run([
      { type: 'chooseSignIn' },
      { type: 'chooseProvider', provider: 'wallet' },
      { type: 'authSucceeded', hasProfile: true, name: 'Ana' },
    ]);
    expect(state.step).toBe('comeback');
    expect(state.name).toBe('Ana');
  });

  it('a guest tap on a session the core still holds goes on like a sign-in', () => {
    const waiting = run([{ type: 'playAsGuest' }]);
    expect(
      reduceFlow(waiting, {
        type: 'authSucceeded',
        hasProfile: false,
        name: '',
      }).step,
    ).toBe('avatar_create');
    expect(
      reduceFlow(waiting, {
        type: 'authSucceeded',
        hasProfile: true,
        name: 'Ana',
      }).step,
    ).toBe('comeback');
  });

  it('returns to Account Home when the guest sign-in fails', () => {
    const waiting = run([{ type: 'playAsGuest' }]);
    expect(waiting.step).toBe('account_guest_create');
    expect(reduceFlow(waiting, { type: 'authFailed', message: 'x' }).step).toBe(
      'account_home',
    );
  });

  it('returns to sign-in with a message when auth fails, and ignores stale auth results', () => {
    const waiting = run([
      { type: 'chooseSignIn' },
      { type: 'chooseProvider', provider: 'apple' },
    ]);
    const failed = reduceFlow(waiting, { type: 'authFailed', message: 'nope' });
    expect(failed.step).toBe('auth_home');
    expect(failed.error).toBe('nope');
    const cancelled = reduceFlow(waiting, { type: 'back' });
    expect(cancelled.step).toBe('auth_home');
    expect(
      reduceFlow(cancelled, {
        type: 'authSucceeded',
        hasProfile: true,
        name: 'x',
      }).step,
    ).toBe('auth_home');
  });

  it('email goes through the address, then the code, then succeeds', () => {
    const entry = run([
      { type: 'chooseSignIn' },
      { type: 'chooseProvider', provider: 'email' },
    ]);
    expect(entry.step).toBe('auth_otp_start');
    const code = reduceFlow(entry, { type: 'emailSent', email: 'a@b.co' });
    expect(code.step).toBe('auth_otp_entercode');
    expect(code.email).toBe('a@b.co');
    // An accepted code shows "Confirming login..." until the profile is read.
    const confirming = reduceFlow(code, { type: 'codeAccepted' });
    expect(confirming.step).toBe('auth_verify');
    const done = reduceFlow(confirming, {
      type: 'authSucceeded',
      hasProfile: true,
      name: 'Ana',
    });
    expect(done.step).toBe('comeback');
    expect(
      reduceFlow(confirming, { type: 'authFailed', message: 'x' }).step,
    ).toBe('auth_home');
    expect(reduceFlow(confirming, { type: 'back' }).step).toBe(
      'auth_otp_start',
    );
    expect(reduceFlow(entry, { type: 'codeAccepted' }).step).toBe(
      'auth_otp_start',
    );
  });

  it('a new account goes from Confirming login to the avatar, and Comeback goes back to the providers', () => {
    const confirming = run([
      { type: 'chooseSignIn' },
      { type: 'chooseProvider', provider: 'email' },
      { type: 'emailSent', email: 'a@b.co' },
      { type: 'codeAccepted' },
    ]);
    expect(
      reduceFlow(confirming, {
        type: 'authSucceeded',
        hasProfile: false,
        name: '',
      }).step,
    ).toBe('avatar_create');
    const back = run([
      { type: 'chooseSignIn' },
      { type: 'chooseProvider', provider: 'google' },
      { type: 'authSucceeded', hasProfile: true, name: 'Ana' },
    ]);
    expect(back.step).toBe('comeback');
    expect(reduceFlow(back, { type: 'back' }).step).toBe('auth_home');
  });

  it('back from the code returns to the address, and a late code result is ignored', () => {
    const code = run([
      { type: 'chooseSignIn' },
      { type: 'chooseProvider', provider: 'email' },
      { type: 'emailSent', email: 'a@b.co' },
    ]);
    const entry = reduceFlow(code, { type: 'back' });
    expect(entry.step).toBe('auth_otp_start');
    expect(reduceFlow(entry, { type: 'back' }).step).toBe('auth_home');
    expect(
      reduceFlow(entry, { type: 'authSucceeded', hasProfile: false, name: '' })
        .step,
    ).toBe('auth_otp_start');
    expect(
      reduceFlow(initialFlow, { type: 'emailSent', email: 'x@y.zz' }).step,
    ).toBe('dcl_splash');
  });

  it('back walks up the tree and never mutates', () => {
    const state = run([{ type: 'chooseSignIn' }]);
    expect(reduceFlow(state, { type: 'back' }).step).toBe('account_home');
    expect(state.step).toBe('auth_home');
    expect(reduceFlow(initialFlow, { type: 'back' })).toBe(initialFlow);
  });
});

describe('isValidName', () => {
  it('accepts up to 15 letters, digits and inner spaces', () => {
    expect(isValidName('Mateo')).toBe(true);
    expect(isValidName('Zara Skyforge')).toBe(true);
    expect(isValidName('a')).toBe(true);
    expect(isValidName('')).toBe(false);
    expect(isValidName('  Ana3 ')).toBe(false);
    expect(isValidName('Ana!')).toBe(false);
    expect(isValidName('a'.repeat(16))).toBe(false);
  });

  it('accepts accented letters (#3078)', () => {
    expect(isValidName('Ñoqui')).toBe(true);
    expect(isValidName('Maçã')).toBe(true);
    expect(isValidName('José')).toBe(true);
    expect(isValidName('Ação')).toBe(true);
    expect(isValidName('José María')).toBe(true);
    expect(isValidName('Mac\u0327a\u0303')).toBe(true);
    expect(isValidName('a!b')).toBe(false);
    expect(isValidName('ab_c')).toBe(false);
    expect(isValidName('😀😀😀')).toBe(false);
  });
});
