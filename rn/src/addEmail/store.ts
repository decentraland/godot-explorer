import { useEffect, useState, useSyncExternalStore } from 'react';
import { Dimensions } from 'react-native';
import { trackClick, trackScreen } from '../analytics';
import { core } from '../core';
import { forgetEmailCheck } from './api';

/** Where the card was tapped, as 1.x's `shown_in`. */
export type ShownIn = 'discover_pregame' | 'discover_ingame' | 'settings';

/** A flow started by something other than the upgrade card: it titles the dialog and tags the
 * account creation, as 1.x's `SOURCE_LOGIN_STREAK` did. */
export type AddEmailSource = 'login_streak';

/** One opening of the flow; `landscape` when it was started from the in-world Settings. */
export type AddEmailOpening = {
  id: number;
  landscape: boolean;
  source?: AddEmailSource;
};

let open: AddEmailOpening | null = null;
let opened = 0;
let linked: { address: string | undefined; email: string } | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

export function subscribeAddEmail(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Opens the flow over whatever screen the card is on; a `source` is not the card's tap. */
export function startAddEmail(shownIn: ShownIn, source?: AddEmailSource): void {
  if (!source) {
    trackClick('UPGRADE_NOTICE_TAP', 'UPGRADE_NOTICE_SHOW', {
      shown_in: shownIn,
    });
  }
  if (!open) {
    const { width, height } = Dimensions.get('window');
    open = { id: ++opened, landscape: width > height, source };
    notify();
  }
}

export function closeAddEmail(): void {
  open = null;
  notify();
}

/** The opening of the flow on screen, if any: each one starts from the email step. */
export function useAddEmailOpen(): AddEmailOpening | null {
  return useSyncExternalStore(subscribeAddEmail, () => open);
}

/** The email was added: the cards go away and Settings shows the address. */
export function emailLinked(email: string): void {
  linked = { address: core().address(), email };
  forgetEmailCheck();
  notify();
}

/** The email this account added during this session. */
export function linkedEmail(): string | null {
  return linked && linked.address === core().address() ? linked.email : null;
}

export function discoverShownIn(): ShownIn {
  return core().state().tag === 'InWorld'
    ? 'discover_ingame'
    : 'discover_pregame';
}

/**
 * Whether a card offers to add an email: unknown until `check` answers, so an account that already
 * has one never sees it flash, and asked again once the flow adds one. A card with no `shownIn` is
 * drawn where nobody sees it and is not reported.
 */
export function useNeedsEmail(
  check: () => Promise<boolean>,
  shownIn: ShownIn | null,
): boolean | undefined {
  const [needs, setNeeds] = useState<boolean>();
  useEffect(() => {
    let live = true;
    const ask = () => {
      check().then(
        answer => live && setNeeds(answer),
        () => live && setNeeds(false),
      );
    };
    ask();
    const off = subscribeAddEmail(ask);
    return () => {
      live = false;
      off();
    };
  }, [check]);
  useEffect(() => {
    if (needs && shownIn) {
      trackScreen('UPGRADE_NOTICE_SHOW', { shown_in: shownIn });
    }
  }, [needs, shownIn]);
  return needs;
}
