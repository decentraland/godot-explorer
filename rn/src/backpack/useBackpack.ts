import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { CameraFocus, Control } from '../core/native';
import { BackpackApi, getBackpackApi } from './api';
import {
  activeSlot,
  BackpackState,
  initialBackpack,
  reduceBackpack,
} from './backpackState';
import { Wearable } from './catalog';
import { Emote, EMOTE_SLOTS } from './emotes';
import { tapEmote } from './emoteLogic';
import { wearableCommand } from './selection';
import {
  cameraFocusForSection,
  ColorTarget,
  coreColorTarget,
} from './taxonomy';
import { CatalogState, useCatalog } from './useCatalog';
import { saveOnLeave } from './saveAvatar';
import { openCredits } from './credits';
import {
  cardAction,
  ctaLabel,
  genderOf,
  RecommendedItem,
  RecommendedKind,
} from './recommended';

const TOAST_MS = 900;
const BUSY_MS = 3000;

export type BackpackOptions = {
  api?: BackpackApi;
  initial?: Partial<BackpackState>;
  /** Saves the avatar when the screen goes away; off for a flow that decides when to save. */
  save?: boolean;
  /** iOS in-app purchases: the "Recommended for you" row under the player's items. */
  shop?: boolean;
  /** Credits balance, null until it loads. */
  balance?: number | null;
};

/** What the recommended rows need from the controller; null when there is no row. */
export type ShopController = {
  /** Suggestions for a slot (`category` null for All), fetched once per Backpack visit. */
  load: (
    kind: RecommendedKind,
    category: string | null,
  ) => Promise<RecommendedItem[]>;
  balance: number;
  /** The suggestion being tried on, by urn. */
  selected: string | null;
  select: (item: RecommendedItem, kind: RecommendedKind) => void;
  /** The selected card's bar: the item's page, or GET CREDITS. */
  action: (item: RecommendedItem) => void;
  /** The button under the row: the Shop, or GET CREDITS. */
  cta: (kind: RecommendedKind) => void;
};

/** Everything a Backpack layout needs: UI state, loaded catalog, avatar and the actions on it. */
export function useBackpack(options: BackpackOptions = {}) {
  const api = options.api ?? getBackpackApi();
  const [state, dispatch] = useReducer(reduceBackpack, {
    ...initialBackpack,
    ...options.initial,
  });
  const { catalog, retry } = useCatalog(api);
  const avatar = api.useAvatar();
  const holdToast = options.initial?.equippedToast === true;
  const [busy, setBusy] = useState<string | null>(null);

  // Leaving the Backpack (back, another tab, the world) saves what it left on the avatar.
  const save = options.save ?? true;
  useEffect(() => (save ? () => saveOnLeave(api) : undefined), [api, save]);

  // An emote played in Emotes stops when the player goes back to Wearables or leaves.
  const mode = state.mode;
  useEffect(() => {
    if (mode === 'emotes') {
      return () => api.send(new Control.StopPreviewEmote());
    }
    return undefined;
  }, [api, mode]);

  const dressed = activeSlot(state);
  const focus =
    state.mode === 'emotes'
      ? CameraFocus.Overall
      : cameraFocusForSection(state.tab, dressed?.category);
  useEffect(() => {
    api.send(new Control.FocusCamera({ focus }));
  }, [api, focus]);

  // The avatar event is the engine's answer to an equip/unequip: it ends the pending dim.
  useEffect(() => setBusy(null), [avatar]);
  useEffect(() => {
    if (busy === null) {
      return undefined;
    }
    const timer = setTimeout(() => setBusy(null), BUSY_MS);
    return () => clearTimeout(timer);
  }, [busy]);

  useEffect(() => {
    // A toast the screen starts with (previews) stays up.
    if (!state.equippedToast || holdToast) {
      return undefined;
    }
    const timer = setTimeout(() => dispatch({ type: 'toastDone' }), TOAST_MS);
    return () => clearTimeout(timer);
  }, [state.equippedToast, holdToast]);

  // A suggestion tried on (never saved: the core's avatar doesn't change). It comes off when the
  // player changes section or mode, equips one of their own items, or leaves.
  const [tryOn, setTryOn] = useState<{
    item: RecommendedItem;
    kind: RecommendedKind;
  } | null>(null);
  const tryOnRef = useRef(tryOn);
  tryOnRef.current = tryOn;
  const takeOff = useCallback(() => {
    const current = tryOnRef.current;
    if (current?.kind === 'wearables') {
      api.send(new Control.PreviewWearable({ urn: '' }));
    }
    setTryOn(null);
  }, [api]);
  const slotKey = activeSlot(state)?.key;
  useEffect(() => takeOff, [takeOff, state.mode, state.tab, slotKey]);

  const toggleWearable = useCallback(
    (item: Wearable, equipped: boolean) => {
      const command = wearableCommand(item, equipped);
      if (command) {
        // The edit redraws the real look, which replaces the one tried on.
        setTryOn(null);
        setBusy(item.id);
        api.send(command);
      }
    },
    [api],
  );

  const setColor = useCallback(
    (target: ColorTarget) => (color: string) =>
      api.send(
        new Control.SetColor({ target: coreColorTarget(target), color }),
      ),
    [api],
  );

  const emoteSlots = useMemo(
    () =>
      (avatar?.emotes ?? Array.from({ length: EMOTE_SLOTS }, () => '')).slice(
        0,
        EMOTE_SLOTS,
      ),
    [avatar],
  );

  const pressEmote = useCallback(
    (emote: Emote) => {
      const tap = tapEmote(
        emote,
        emoteSlots,
        state.emoteSlot,
        state.pendingEmote,
      );
      tap.commands.forEach(command => api.send(command));
      if (tap.equippedSlot !== null) {
        dispatch({ type: 'emoteEquipped', slot: tap.equippedSlot });
      } else {
        dispatch({ type: 'emotePending', id: tap.pending });
      }
    },
    [api, emoteSlots, state.emoteSlot, state.pendingEmote],
  );

  // Nothing to show until the core has reported a look. Not `busy`: the core echoes the edit as it
  // sends it, so `busy` ends while the engine is still dressing and the hole would blink.
  const dressing = avatar === null;
  const selectEmoteSlot = useCallback(
    (slot: number) => {
      dispatch({ type: 'emoteSlot', slot });
      if (emoteSlots[slot]) {
        api.send(new Control.PlayPreviewEmote({ urn: emoteSlots[slot] }));
      }
    },
    [api, emoteSlots],
  );

  const shopping = useMemo(
    () => !!options.shop && api.canShop(),
    [api, options.shop],
  );
  const balance = options.balance ?? 0;
  const gender = avatar ? genderOf(avatar.bodyShape) : null;
  const suggestions = useRef(new Map<string, Promise<RecommendedItem[]>>());
  const load = useCallback(
    (kind: RecommendedKind, category: string | null) => {
      const key = `${kind}:${category ?? 'all'}`;
      let pending = suggestions.current.get(key);
      if (!pending) {
        pending = api
          .loadRecommended(kind, category, gender)
          .catch(() => [] as RecommendedItem[]);
        suggestions.current.set(key, pending);
      }
      return pending;
    },
    [api, gender],
  );
  const selectedUrn = tryOn?.item.urn ?? null;
  const shop = useMemo<ShopController | null>(
    () =>
      shopping
        ? {
            load,
            balance,
            selected: selectedUrn,
            select: (item, kind) => {
              if (tryOnRef.current?.item.urn === item.urn) {
                takeOff();
                return;
              }
              api.send(
                kind === 'wearables'
                  ? new Control.PreviewWearable({ urn: item.urn })
                  : new Control.PlayPreviewEmote({ urn: item.urn }),
              );
              setTryOn({ item, kind });
            },
            action: item =>
              cardAction(balance, item.price) === 'detail'
                ? api.openShop({ item }, gender)
                : openCredits(),
            cta: kind =>
              ctaLabel(balance, tryOnRef.current?.item.price ?? null) ===
              'get_credits'
                ? openCredits()
                : api.openShop({ kind }, gender),
          }
        : null,
    [shopping, load, balance, selectedUrn, takeOff, api, gender],
  );

  return {
    state,
    dispatch,
    catalog: catalog as CatalogState,
    retry,
    avatar,
    busy,
    dressing,
    slot: activeSlot(state),
    emoteSlots,
    toggleWearable,
    setColor,
    pressEmote,
    selectEmoteSlot,
    shop,
    openMarketplace: api.openMarketplace,
  };
}

export type BackpackController = ReturnType<typeof useBackpack>;
