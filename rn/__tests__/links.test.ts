import { applyRouted, onLinkTarget, targetOf } from '../src/app/links';
import {
  isBenchmarkLaunch,
  takePreviewLaunch,
  trackInitialLink,
  whenInitialLinkRouted,
} from '../src/flow/launchLink';
import { setCoreForTests } from '../src/core';
import { createMockCore } from '../src/core/mock';
import {
  ConfigParam,
  Effect,
  Navigation,
  AnalyticsEvent,
  StartKind,
} from '../src/core/native';

afterEach(() => setCoreForTests(undefined));

describe('deep link targets', () => {
  it('limits reference entry to a routed cold GP preview and its world', async () => {
    const realm = 'http://192.168.1.2:4321';
    const url = 'decentraland://open?bench-reference=1';
    const gp = new Effect.Config({ param: new ConfigParam.GpBenchmark() });
    const preview = new Effect.SetPreviewUrl({ url: realm });
    trackInitialLink(Promise.resolve({ url, effects: [preview, gp] }));
    await whenInitialLinkRouted();
    expect(takePreviewLaunch()).toBe(true);
    expect(takePreviewLaunch()).toBe(false);
    expect(isBenchmarkLaunch(realm)).toBe(true);
    expect(isBenchmarkLaunch('other')).toBe(false);
    for (const link of [
      { url, effects: [gp] },
      { url, effects: [preview] },
      { url: 'decentraland://open', effects: [preview, gp] },
      undefined,
    ]) {
      trackInitialLink(Promise.resolve(link));
      await whenInitialLinkRouted();
      expect(isBenchmarkLaunch()).toBe(false);
    }
  });

  it('turns a teleport into the world to enter and a place link into its sheet', () => {
    const world = targetOf(
      new Navigation.Teleport({ realm: undefined, parcel: { x: 10, y: -4 } }),
    );
    expect(world).toMatchObject({ kind: 'world', place: { x: 10, y: -4 } });
    expect(targetOf(new Navigation.OpenPlace({ id: 'p1' }))).toEqual({
      kind: 'place',
      placeId: 'p1',
    });
    expect(targetOf(new Navigation.OpenEvent({ id: 'e1' }))).toEqual({
      kind: 'event',
      eventId: 'e1',
    });
    expect(targetOf(new Navigation.OpenDiscover())).toEqual({
      kind: 'discover',
    });
    expect(
      targetOf(new Navigation.JoinWorld({ realm: 'foo.dcl.eth' })),
    ).toMatchObject({ kind: 'world', place: { world: true } });
  });

  it('records the campaign token and the push open, and tells the shell where to go', () => {
    const core = createMockCore();
    const captured: string[] = [];
    core.captureCampaignToken = token => {
      captured.push(token);
      return true;
    };
    const tracked: string[] = [];
    core.track = name => {
      tracked.push(name);
      return Promise.resolve() as never;
    };
    setCoreForTests(core);

    const seen: string[] = [];
    const off = onLinkTarget(target => seen.push(target.kind));
    applyRouted({
      navigation: new Navigation.OpenDiscover(),
      effects: [
        new Effect.Config({
          param: new ConfigParam.CampaignToken({ token: 'summer' }),
        }),
        new Effect.Analytics({
          event: new AnalyticsEvent.PushOpened({
            campaignId: 'c',
            pushId: 'p',
            startKind: StartKind.Warm,
          }),
        }),
      ],
    });
    off();

    expect(captured).toEqual(['summer']);
    expect(tracked).toEqual(['Push Opened']);
    expect(seen).toEqual(['discover']);
  });

  it('keeps a link that arrives before the shell subscribes and hands it over once', () => {
    applyRouted({
      navigation: new Navigation.OpenPlace({ id: 'p9' }),
      effects: [],
    });
    const seen: string[] = [];
    const off = onLinkTarget(target => seen.push(target.kind));
    off();
    const again = onLinkTarget(target => seen.push(target.kind));
    again();
    expect(seen).toEqual(['place']);
  });
});
