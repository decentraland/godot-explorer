import type { Place } from '../discover/api';
import type { CardOrigin } from '../discover/metrics';
import type { NavKey } from '@dcl/ui-native';

/**
 * Route name -> params. Feature packages add their sheets by augmenting this interface
 * (`declare module '../app/routes' { interface RouteParams { ... } }`) and calling `registerScreen`.
 */
export interface RouteParams {
  home: undefined;
  world: { place: Place };
  /** `origin`: the card that opened the sheet, absent when a link did. */
  placeDetail: { placeId: string; origin?: CardOrigin };
  eventDetail: { eventId: string };
  friendDetail: { address: string; origin?: CardOrigin };
  profileEdit: undefined;
  /** `address` opens someone else's profile read-only; absent is the account's own. */
  profile: { address?: string };
  /** Tab bodies other than explore/backpack; rendered inside the home shell. */
  settings: undefined;
}

export type RouteName = keyof RouteParams;

export type Route = {
  [K in RouteName]: RouteParams[K] extends undefined
    ? { name: K; params?: undefined }
    : { name: K; params: RouteParams[K] };
}[RouteName];

/** Extra mount points a package can fill without touching the shell. */
export type SlotName = 'worldDrawer';

export type Tab = NavKey;
