import { createCoreDiscoverApi } from '../src/discover/coreApi';
import { createMockApi } from '../src/discover/mockApi';
import type { Place } from '../src/discover/api';

jest.mock('../src/core/hasNativeCore', () => ({ hasNativeCore: () => true }));
jest.mock('../src/social', () => ({
  socialSession: jest.fn(),
  friendPlace: jest.fn(),
}));

const social = jest.requireMock('../src/social') as {
  socialSession: jest.Mock;
  friendPlace: jest.Mock;
};

const profile = (address: string, picture: string) => ({
  address,
  name: `Friend ${address}`,
  claimed: true,
  picture,
});

describe('Friends online', () => {
  it('carry the face snapshot of each friend', async () => {
    social.socialSession.mockReturnValue({
      current: async () => ({
        friends: [profile('0xa', 'https://f/a.png'), profile('0xb', '')],
      }),
      locate: async () =>
        new Map([
          ['0xa', { kind: 'genesis', x: 1, y: 2 }],
          ['0xb', { kind: 'genesis', x: 3, y: 4 }],
        ]),
    });
    social.friendPlace.mockResolvedValue({ id: 'p', title: 'Plaza' } as Place);
    const friends = await createCoreDiscoverApi(createMockApi()).friends();
    expect(friends.map(f => f.picture)).toEqual(['https://f/a.png', '']);
  });
});
