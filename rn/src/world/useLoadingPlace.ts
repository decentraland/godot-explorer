import { useEffect, useMemo, useState } from 'react';
import { core } from '../core';
import type { Destination } from '../core/native';
import type { Place } from '../discover/api';
import type { FriendLocation } from '../social/locations';
import { listedPlace } from '../social/places';
import { destinationOf, requestedPlace } from './enterPlace';

const bare = (url: string) => url.replace(/\/+$/, '').toLowerCase();
// `dcl_core::realm::is_dcl_ens`: an alphanumeric label before `.dcl.eth`.
const DCL_ENS = /^[a-z0-9]+\.dcl\.eth$/;

/** Where a load goes, as the places service is asked: a Genesis City parcel or a world's name. Null
 * for a realm it does not list, or a Genesis load with no parcel (the realm's spawn point decides). */
export function loadingLocation(
  destination: Destination,
  urls: { mainRealm: string; worldsContentServer: string },
): FriendLocation | null {
  const realm = destination.realm ? bare(destination.realm) : '';
  if (!realm || realm === bare(urls.mainRealm)) {
    const at = destination.parcel;
    return at ? { kind: 'genesis', x: at.x, y: at.y } : null;
  }
  const worlds = `${bare(urls.worldsContentServer)}/`;
  const name = realm.startsWith(worlds) ? realm.slice(worlds.length) : realm;
  return DCL_ENS.test(name) ? { kind: 'world', name } : null;
}

const sameSpot = (a: FriendLocation | null, b: FriendLocation | null) =>
  a !== null && JSON.stringify(a) === JSON.stringify(b);

/** The place a load inside the world goes to: the one `enterPlace` was asked for when it is the
 * same spot (from the first frame), else as 1.x looked it up; undefined until the service answers,
 * and when it lists none or cannot be reached (a `/goto` or a deep link names no place). */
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
  const asked = requestedPlace();
  const known =
    asked && sameSpot(at, loadingLocation(destinationOf(asked), core().urls()))
      ? asked
      : undefined;
  const [found, setFound] = useState<{ at: FriendLocation; place: Place }>();

  useEffect(() => {
    if (!at || known) {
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
  }, [at, known]);

  return known ?? (at && found?.at === at ? found.place : undefined);
}
