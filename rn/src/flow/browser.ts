import { Linking, NativeModules, Platform } from 'react-native';
import InAppBrowser from 'react-native-inappbrowser-reborn';
import { applyRouted } from '../app/links';
import { core } from '../core';
import { onCoreEvents } from '../core/events';
import { Effect_Tags, StartKind } from '../core/native';
import type { Routed } from '../core/native';
import { trackInitialLink } from './launchLink';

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
  Linking.addEventListener('url', ({ url }) => routeLink(url, StartKind.Warm));
  trackInitialLink(
    Linking.getInitialURL().then(
      url =>
        !!url &&
        routeLink(url, StartKind.Cold).effects.some(
          effect => effect.tag === Effect_Tags.SetPreviewUrl,
        ),
    ),
  );
}

/** Opens a web page in the in-app browser, or the system one where there is none. On Android a
 * WalletConnect sign-in goes to the host's WebView, as 1.x did: the tab dies on the way back from
 * the wallet. */
export function openPage(url: string) {
  const webView = NativeModules.DclAuthWebView;
  if (
    Platform.OS === 'android' &&
    webView &&
    /[?&]provider=wallet[-_]connect\b/.test(url)
  ) {
    webView.open(url);
    return;
  }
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
