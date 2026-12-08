import { setCoreForTests } from '../src/core';
import { createMockCore } from '../src/core/mock';
import { createCoreProfileApi } from '../src/profile/coreApi';
import {
  getFacePicture,
  resetFacePictureForTests,
  setFacePicture,
} from '../src/profile/facePicture';
import { getProfileState, loadProfile, resetProfileStore, setProfileFace } from '../src/profile/store';

jest.useFakeTimers();

beforeEach(() => resetFacePictureForTests());
afterEach(() => setCoreForTests(undefined));

describe('the owner’s face picture', () => {
  it('keeps the data URI the engine rendered, and clears it', () => {
    setFacePicture('data:image/png;base64,iVBORw==');
    expect(getFacePicture()).toBe('data:image/png;base64,iVBORw==');
    setFacePicture('');
    expect(getFacePicture()).toBeUndefined();
  });

  it('stands in for the missing snapshot on the owner’s profile only', async () => {
    const core = createMockCore();
    setCoreForTests(core);
    const done = core.signInEmailVerify('a@b.c', '123456');
    await jest.runAllTimersAsync();
    await done;
    setFacePicture('data:image/png;base64,AQID');

    const api = createCoreProfileApi();
    expect((await api.getProfile())?.faceUrl).toBe(
      'data:image/png;base64,AQID',
    );
    expect((await api.getProfile('0x1234'))?.faceUrl).toBeUndefined();
    expect((await api.deployProfile({ description: 'x' })).faceUrl).toBe(
      'data:image/png;base64,AQID',
    );
  });
});

describe('the profile the screens read', () => {
  it('carries the face the engine rendered', async () => {
    const core = createMockCore();
    setCoreForTests(core);
    const done = core.signInEmailVerify('a@b.c', '123456');
    await jest.runAllTimersAsync();
    await done;
    await loadProfile();
    setProfileFace('data:image/png;base64,AQID');
    const state = getProfileState();
    expect(state.status).toBe('ready');
    expect(state.status === 'ready' && state.profile.faceUrl).toBe(
      'data:image/png;base64,AQID',
    );
    resetProfileStore();
  });
});
