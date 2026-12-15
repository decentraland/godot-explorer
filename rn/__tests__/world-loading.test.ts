import {
  SLOW_AFTER_MS,
  TIP_ROTATE_MS,
  TIPS,
  initialLoading,
  loadingReducer,
  percentLabel,
  progressLabel,
  progressValue,
  randomTipIndex,
  tipAt,
} from '../src/world/loadingModel';
import { setLocale } from '../src/i18n';
import { loadingLocation } from '../src/world/useLoadingPlace';

const progress = { loaded: 3, total: 584, mbps: 0.1, percent: 10 };

describe('loadingReducer', () => {
  it('starts loading with an empty progress', () => {
    expect(initialLoading).toMatchObject({
      phase: 'loading',
      progress: { loaded: 0, total: 0, percent: 0 },
    });
  });

  it('stores progress while loading', () => {
    const s = loadingReducer(initialLoading, {
      type: 'progress',
      data: progress,
    });
    expect(s.progress).toEqual(progress);
  });

  it('finishes and stays finished', () => {
    const done = loadingReducer(initialLoading, { type: 'finished' });
    expect(done.phase).toBe('finished');
    expect(loadingReducer(done, { type: 'progress', data: progress })).toBe(
      done,
    );
    expect(loadingReducer(done, { type: 'slow' })).toBe(done);
  });

  it('goes slow only from loading, and run anyway finishes', () => {
    const slow = loadingReducer(initialLoading, { type: 'slow' });
    expect(slow.phase).toBe('slow');
    expect(loadingReducer(slow, { type: 'finished' }).phase).toBe('finished');
    expect(loadingReducer(slow, { type: 'dismiss' }).phase).toBe('finished');
    expect(loadingReducer(slow, { type: 'restart' })).toEqual(initialLoading);
  });

  it('records a failed load', () => {
    expect(loadingReducer(initialLoading, { type: 'failed' }).phase).toBe(
      'failed',
    );
  });

  it('90 seconds is the slow threshold', () => {
    expect(SLOW_AFTER_MS).toBe(90_000);
  });
});

describe('labels', () => {
  it('pads counts to two digits like the design', () => {
    expect(
      progressLabel({ loaded: 0, total: 0, mbps: 0.1, percent: 0 }),
    ).toEqual({
      loaded: '00',
      total: '00',
      speed: '0.10',
    });
    expect(progressLabel(progress)).toEqual({
      loaded: '03',
      total: '584',
      speed: '0.10',
    });
  });

  it('formats and clamps the percent', () => {
    expect(percentLabel(10.4)).toBe('10%');
    expect(percentLabel(99.6)).toBe('99%');
    expect(percentLabel(140)).toBe('100%');
    expect(percentLabel(-3)).toBe('0%');
  });

  it('spaces the percent as the locale does', () => {
    setLocale('es');
    try {
      expect(percentLabel(50)).toBe('50 %');
    } finally {
      setLocale('en');
    }
  });

  it('turns percent into a 0..1 bar value', () => {
    expect(progressValue(50)).toBe(0.5);
    expect(progressValue(250)).toBe(1);
  });
});

describe('tips', () => {
  it('are the three frames, in their order, and wrap around', () => {
    expect(TIPS.map(t => [t.icon, t.key])).toEqual([
      ['menuEmote', 'TIP_EMOTES'],
      ['menuFriends', 'LOADING_TIP_FRIENDS'],
      ['menuChatDm', 'LOADING_TIP_CHAT'],
    ]);
    expect(tipAt(0)).toBe(TIPS[0]);
    expect(tipAt(TIPS.length)).toBe(TIPS[0]);
    expect(tipAt(-1)).toBe(TIPS[TIPS.length - 1]);
  });

  it('start at a random tip and change every 5 seconds, as on 1.x', () => {
    const random = jest.spyOn(Math, 'random');
    random.mockReturnValueOnce(0).mockReturnValueOnce(0.99);
    expect(randomTipIndex()).toBe(0);
    expect(randomTipIndex()).toBe(TIPS.length - 1);
    random.mockRestore();
    expect(TIP_ROTATE_MS).toBe(5000);
  });
});

describe('loadingLocation', () => {
  const urls = {
    mainRealm: 'https://realm-provider-ea.decentraland.org/main',
    worldsContentServer:
      'https://worlds-content-server.decentraland.org/world/',
  };

  it('asks Genesis City by parcel, on the main realm or the default one', () => {
    const parcel = { x: 52, y: -52 };
    expect(
      loadingLocation({ realm: `${urls.mainRealm}/`, parcel }, urls),
    ).toEqual({ kind: 'genesis', x: 52, y: -52 });
    expect(loadingLocation({ parcel }, urls)).toEqual({
      kind: 'genesis',
      x: 52,
      y: -52,
    });
    expect(loadingLocation({ realm: urls.mainRealm }, urls)).toBeNull();
  });

  it('asks a world by name, from its URL or its bare name', () => {
    expect(
      loadingLocation(
        { realm: `${urls.worldsContentServer}Tower.dcl.eth` },
        urls,
      ),
    ).toEqual({ kind: 'world', name: 'tower.dcl.eth' });
    expect(loadingLocation({ realm: 'tower.dcl.eth' }, urls)).toEqual({
      kind: 'world',
      name: 'tower.dcl.eth',
    });
  });

  it('takes only a `.dcl.eth` name with an alphanumeric label as a world', () => {
    expect(loadingLocation({ realm: 'something.eth' }, urls)).toBeNull();
    expect(loadingLocation({ realm: 'my-world.dcl.eth' }, urls)).toBeNull();
    expect(
      loadingLocation({ realm: `${urls.worldsContentServer}.dcl.eth` }, urls),
    ).toBeNull();
  });

  it('names nothing for a realm the places service does not list', () => {
    expect(
      loadingLocation(
        { realm: 'http://127.0.0.1:8000', parcel: { x: 0, y: 0 } },
        urls,
      ),
    ).toBeNull();
  });
});
