import { Linking } from 'react-native';
import InAppBrowser from 'react-native-inappbrowser-reborn';
import { applyRouted } from '../app/links';
import { core } from '../core';
import { onCoreEvents } from '../core/events';
import { StartKind } from '../core/native';
import type { Routed } from '../core/native';
import { trackInitialLink, trackWarmLaunchLink } from './launchLink';

let started = false;
let browserOpen = false;

/**
 * Opens the pages the core asks for (sign-in) and sends every `decentraland://` link back to it.
 * Called once at startup; the browser returns through the deep link, not through this call.
 */
export function startLinkHandling() {
  if (started) {
    return;
  }
  started = true;
  onCoreEvents({ openUrl: ({ url }) => openPage(url) });
  Linking.addEventListener('url', ({ url }) => {
    const routed = routeLink(url, StartKind.Warm);
    trackWarmLaunchLink(url, routed.effects);
  });
  trackInitialLink(
    Linking.getInitialURL().then(url =>
      url
        ? { url, effects: routeLink(url, StartKind.Cold).effects }
        : undefined,
    ),
  );
}

/** Opens a web page in the in-app browser, or the system one where there is none. */
export function openPage(url: string) {
  InAppBrowser.isAvailable()
    .then(available => (available ? openAndWatch(url) : Linking.openURL(url)))
    .catch(() => Linking.openURL(url));
}

/** A tab the player closes ends the sign-in it was opened for; one we close after the link returns does not. */
async function openAndWatch(url: string) {
  browserOpen = true;
  try {
    const result = await InAppBrowser.open(url);
    if (result.type === 'cancel' && core().state().tag === 'SigningIn') {
      core().cancelSignIn();
    }
  } finally {
    browserOpen = false;
  }
}

function routeLink(url: string, start: StartKind): Routed {
  // Only a tab we opened: on web there is no native module behind `close`.
  if (browserOpen) {
    InAppBrowser.close();
  }
  const routed = core().handleDeepLink(url, start);
  applyRouted(routed);
  return routed;
}
