import { core } from '../core';
import { hasNativeCore } from '../core/hasNativeCore';
import { fetchDiscover, mainRealm } from '../discover/api';
import { deviceDetails } from '../platform/deviceFacts';
import { createCoreNotificationsApi } from './coreNotificationsApi';
import { coreSocialApi } from './coreSocialApi';
import type { DiscoverFeed, MenuApi, SceneInfo } from './types';

const safeVersion = (): string => {
  try {
    return core().version();
  } catch {
    return '';
  }
};

const fallbackScene = (): SceneInfo => ({
  title: 'Decentraland',
  creator: '',
  link: core().sceneLinkUrl(mainRealm(), 0, 0),
});

/**
 * Scene, screenshots and notifications come from the core, the discover feed from the public
 * places/events APIs, friends from the social service. Without the engine the core is a mock with
 * no identity to sign with, so friends stay with `base`.
 */
export function createCoreMenuApi(
  base: MenuApi,
  fetchImpl: typeof fetch = fetch,
): MenuApi {
  return {
    ...base,
    scene: async (): Promise<SceneInfo> => {
      try {
        const { title, creator, parcel, realm, genesis } =
          await core().currentScene();
        return {
          title: title || fallbackScene().title,
          creator,
          link: core().sceneLinkUrl(
            genesis ? mainRealm() : realm,
            parcel.x,
            parcel.y,
          ),
        };
      } catch {
        return fallbackScene();
      }
    },
    captureScreenshot: async () => `file://${await core().captureScreenshot()}`,
    submitBugReport: async report => {
      const device = await deviceDetails();
      await core().submitBugReport({
        category: report.category,
        description: report.description,
        screenshots: report.screenshots,
        operatingSystem: device.osVersion,
        device: `${device.brand} ${device.model}`.trim(),
        graphicsCard: device.socModel || device.hardware,
        ramMb: BigInt(Math.round(device.totalRamMb)),
        clientVersion: safeVersion(),
        coordinates: '',
      });
    },
    discover: async (): Promise<DiscoverFeed> => {
      const { featured, events } = await fetchDiscover(fetchImpl);
      return {
        featured,
        events,
        featuredEvents: events.filter(e => e.featured).map(e => e.id),
      };
    },
    ...createCoreNotificationsApi(),
    ...(hasNativeCore() ? coreSocialApi : {}),
  };
}
