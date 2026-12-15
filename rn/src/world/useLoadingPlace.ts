import { useEffect, useMemo, useState } from 'react';
import { core } from '../core';
import type { Destination } from '../core/native';
import type { Place } from '../discover/api';
import type { FriendLocation } from '../social/locations';
import { listedPlace } from '../social/places';

const bare = (url: string) => url.replace(/\/+$/, '').toLowerCase();

/** Where a load goes, as the places service is asked: a Genesis City parcel or a world's name. Null
 * for a realm it does not list, or a Genesis load with no parcel (the realm's spawn point decides). */
export function loadingLocation(
  destination: Destination,
  urls: { mainRealm: string; worldsContentServer: string },
): FriendLocation | null {
  const realm = destination.realm ? bare(destination.realm) : '';
  const worlds = bare(urls.worldsContentServer);
  if (!realm || realm === bare(urls.mainRealm)) {
    const at = destination.parcel;
    return at ? { kind: 'genesis', x: at.x, y: at.y } : null;
  }
  if (realm.startsWith(`${worlds}/`)) {
    return { kind: 'world', name: realm.slice(worlds.length + 1) };
  }
  return !realm.includes('://') && realm.endsWith('.eth')
    ? { kind: 'world', name: realm }
    : null;
}

/** The place a load inside the world goes to, as 1.x looked it up; undefined until the service
 * answers, and when it lists none or cannot be reached. */
export function useLoadingPlace(
  destination: Destination | undefined,
): Place | undefined {
  const realm = destination?.realm;
  const x = destination?.parcel?.x;
  const y = destination?.parcel?.y;
  const at = useMemo(
    () =>
      loadingLocation(
        {
          realm,
          parcel: x === undefined || y === undefined ? undefined : { x, y },
        },
        core().urls(),
      ),
    [realm, x, y],
  );
  const [found, setFound] = useState<{ at: FriendLocation; place: Place }>();

  useEffect(() => {
    if (!at) {
      return undefined;
    }
    let current = true;
    listedPlace(at)
      .then(place => {
        if (current && place) {
          setFound({ at, place });
        }
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [at]);

  return at && found?.at === at ? found.place : undefined;
}
