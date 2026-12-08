import { setCoreForTests, type CoreApi } from '../src/core';
import { startSocial, subscribeSocial } from '../src/social';
import type { SocialChange } from '../src/social/session';

type FakeSession = {
  listeners: Set<(change: SocialChange) => void>;
  stopped: boolean;
};
const mockSessions: FakeSession[] = [];
jest.mock('../src/social/session', () => ({
  createSocialSession: () => {
    const fake: FakeSession = { listeners: new Set(), stopped: false };
    mockSessions.push(fake);
    return {
      subscribe: (listener: (change: SocialChange) => void) => {
        fake.listeners.add(listener);
        return () => fake.listeners.delete(listener);
      },
      start: () => {},
      stop: () => {
        fake.stopped = true;
        fake.listeners.clear();
      },
    };
  },
}));

const emit = (session: FakeSession, change: SocialChange) =>
  session.listeners.forEach(listener => listener(change));

describe('social sessions', () => {
  it('forwards the current session and says when it is replaced', () => {
    let tag = 'SignedOut';
    let address = '0xA';
    let stateChanged = (_state: unknown) => {};
    setCoreForTests({
      state: () => ({ tag }),
      address: () => address,
      addListener: (listener: { stateChanged: typeof stateChanged }) => {
        stateChanged = listener.stateChanged;
      },
    } as unknown as CoreApi);
    const seen: SocialChange[] = [];
    subscribeSocial(change => seen.push(change));
    const stop = startSocial();
    expect(mockSessions).toHaveLength(0);

    tag = 'SignedIn';
    stateChanged({ tag });
    emit(mockSessions[0], 'nearby');
    expect(seen).toEqual(['friends', 'nearby']);

    address = '0xB';
    stateChanged({ tag });
    expect(mockSessions[0].stopped).toBe(true);
    emit(mockSessions[1], 'nearby');
    expect(seen).toEqual(['friends', 'nearby', 'friends', 'nearby']);

    stop();
    setCoreForTests(undefined);
  });

  it('gives guests a session: the guest login is a real wallet', () => {
    setCoreForTests({
      state: () => ({ tag: 'SignedIn' }),
      isGuest: () => true,
      address: () => '0xGuest',
      addListener: () => {},
    } as unknown as CoreApi);
    const before = mockSessions.length;
    const stop = startSocial();
    expect(mockSessions).toHaveLength(before + 1);
    stop();
    setCoreForTests(undefined);
  });
});
