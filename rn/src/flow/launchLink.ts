import { ConfigParam_Tags, Effect_Tags } from '../core/native';
import type { Effect } from '../core/native';

let initialLink: Promise<void> = Promise.resolve();
let previewLaunch = false;
let benchmarkRealm: string | undefined;

export const isBenchmarkLaunch = (realm?: string) =>
  benchmarkRealm !== undefined && (realm === undefined || realm === benchmarkRealm);

/** Only the cold, routed preview can opt into reference entry. */
export function trackInitialLink(
  routing: Promise<{ url: string; effects: Effect[] } | undefined>,
) {
  initialLink = routing.then(link => {
    const preview = link?.effects.find(e => e.tag === Effect_Tags.SetPreviewUrl);
    previewLaunch = !!preview;
    benchmarkRealm = undefined;
    if (
      link &&
      preview &&
      /[?&]bench-reference=1(?:&|$)/.test(link.url) &&
      link.effects.some(
        e =>
          e.tag === Effect_Tags.Config &&
          e.inner.param.tag === ConfigParam_Tags.GpBenchmark,
      )
    ) {
      benchmarkRealm = preview.inner.url;
    }
  });
}

/** Resolves once the link that launched the app, if any, has been routed. */
export const whenInitialLinkRouted = () => initialLink;

/** Whether a preview link launched the app. Handed out once, so a later sign-out does not repeat it. */
export function takePreviewLaunch(): boolean {
  const launched = previewLaunch;
  previewLaunch = false;
  return launched;
}
