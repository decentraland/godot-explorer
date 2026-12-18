import { ConfigParam_Tags, Effect_Tags } from '../core/native';
import type { Effect } from '../core/native';

let initialLink: Promise<void> = Promise.resolve();
let previewLaunch = false;
let benchmarkRealm: string | undefined;
let sawLink = false;
let launchConsumed = false;

function recordLaunchLink(link?: { url: string; effects: Effect[] }) {
  if (!link) {
    if (!sawLink) {
      previewLaunch = false;
      benchmarkRealm = undefined;
    }
    return;
  }
  sawLink = true;
  const preview = link.effects.find(e => e.tag === Effect_Tags.SetPreviewUrl);
  previewLaunch = !!preview;
  benchmarkRealm = undefined;
  if (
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
}

export const isBenchmarkLaunch = (realm?: string) =>
  benchmarkRealm !== undefined &&
  (realm === undefined || realm === benchmarkRealm);

/** Only the cold, routed preview can opt into reference entry. */
export function trackInitialLink(
  routing: Promise<{ url: string; effects: Effect[] } | undefined>,
) {
  initialLink = routing.then(recordLaunchLink);
}

/** iOS can hand the launch URL through the scene URL callback instead of getInitialURL. */
export function trackWarmLaunchLink(url: string, effects: Effect[]) {
  if (!launchConsumed && !sawLink) {
    recordLaunchLink({ url, effects });
  }
}

/** Resolves once the link that launched the app, if any, has been routed. */
export const whenInitialLinkRouted = () => initialLink;

/** Whether a preview link launched the app. Handed out once, so a later sign-out does not repeat it. */
export function takePreviewLaunch(): boolean {
  launchConsumed = true;
  const launched = previewLaunch;
  previewLaunch = false;
  return launched;
}
