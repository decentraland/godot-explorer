import { act, create } from 'react-test-renderer';
import { createMockApi, setProfileApi } from '../src/profile/api';
import { MOCK_PROFILE } from '../src/profile/mockData';
import { resetProfileStore } from '../src/profile/store';
import { useOwnPicture } from '../src/profile/useOwnPicture';

function Probe({ out }: { out: string[] }) {
  out.push(useOwnPicture());
  return null;
}

describe('useOwnPicture', () => {
  beforeEach(() => resetProfileStore());

  it('loads the profile on its own and returns the face', async () => {
    setProfileApi(
      createMockApi({
        profile: { ...MOCK_PROFILE, faceUrl: 'https://f/me.png' },
      }),
    );
    const seen: string[] = [];
    await act(async () => {
      create(<Probe out={seen} />);
    });
    expect(seen[0]).toBe('');
    expect(seen[seen.length - 1]).toBe('https://f/me.png');
  });

  it('stays empty when the profile has no face', async () => {
    setProfileApi(
      createMockApi({ profile: { ...MOCK_PROFILE, faceUrl: undefined } }),
    );
    const seen: string[] = [];
    await act(async () => {
      create(<Probe out={seen} />);
    });
    expect(seen[seen.length - 1]).toBe('');
  });
});
