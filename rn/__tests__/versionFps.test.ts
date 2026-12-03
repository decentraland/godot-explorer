import { showsVersion } from '../src/hud/VersionFps';

describe('version line', () => {
  it('shows only for builds that are not a plain release', () => {
    expect(showsVersion('')).toBe(false);
    expect(showsVersion('2.0.0')).toBe(false);
    expect(showsVersion('1.15.0-cb9ce77-debug-dev')).toBe(true);
  });
});
