import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { socialSession, subscribeSocial } from '../social';
import { t } from '../i18n';
import type { HudApi } from './hudApi';
import { chatFeedReducer, initialChatFeed } from './chatFeed';
import { SYSTEM_ADDRESS, systemLine } from './chatModel';
import type { ChatProfile, SystemKind } from './types';

export const fullName = (p: ChatProfile): string => `${p.name}${p.tag}`;

/** Chat history, unread count and the profiles of everyone who spoke, fed by the HUD api. */
export function useChatFeed(api: HudApi, chatOpen: boolean, welcome = true) {
  const [feed, dispatch] = useReducer(chatFeedReducer, initialChatFeed);
  const [profiles, setProfiles] = useState<Record<string, ChatProfile>>({});
  const [own, setOwn] = useState<ChatProfile | null>(null);
  const open = useRef(chatOpen);
  const seq = useRef(0);
  const welcomed = useRef(false);
  open.current = chatOpen;

  const session = useSyncExternalStore(subscribeSocial, socialSession);
  useEffect(() => {
    dispatch({ type: 'filter', hidden: () => true });
    setProfiles({});
    setOwn(null);
    welcomed.current = false;
    return subscribeSocial(change => {
      if (session && change === 'friends') {
        dispatch({ type: 'filter', hidden: session.hidesChat });
      }
    });
  }, [session]);

  useEffect(() => {
    let alive = true;
    const remember = (profile: ChatProfile) =>
      alive &&
      setProfiles(prev =>
        prev[profile.address] ? prev : { ...prev, [profile.address]: profile },
      );
    api
      .ownProfile()
      .then(profile => {
        if (alive) {
          setOwn(profile);
          remember(profile);
        }
      })
      .catch(() => {});
    // `welcome` goes false and back on every load inside the world; the line shows once.
    if (welcome && !welcomed.current) {
      welcomed.current = true;
      dispatch({
        type: 'line',
        chatOpen: false,
        line: {
          id: 'welcome',
          address: SYSTEM_ADDRESS,
          message: t('CHAT_SYSTEM_WELCOME'),
          timestamp: Date.now(),
          kind: 'info',
        },
      });
    }
    const stop = api.subscribe(async event => {
      if (event.type === 'chat') {
        const chatWasOpen = open.current;
        if (
          session &&
          !session.mutesReady &&
          event.data.address !== SYSTEM_ADDRESS
        ) {
          await session.loadMutes().catch(() => undefined);
          if (!alive) return;
        }
        seq.current += 1;
        const { address, message, timestamp, profile } = event.data;
        if (session !== socialSession() || session?.hidesChat(address)) return;
        const id = `${timestamp}-${seq.current}`;
        dispatch({
          type: 'line',
          chatOpen: chatWasOpen || open.current,
          line:
            address === SYSTEM_ADDRESS
              ? { id, address, timestamp, ...systemLine(message) }
              : { id, address, message, timestamp },
        });
        if (profile) {
          remember(profile);
        } else if (address !== SYSTEM_ADDRESS) {
          api
            .resolveProfile(address)
            .then(remember)
            .catch(() => {});
        }
      } else if (event.type === 'unread_chat' && event.data.count === 0) {
        // Positive engine totals include muted senders; only delivered lines count here.
        dispatch({ type: 'read' });
      }
    });
    return () => {
      alive = false;
      stop();
    };
  }, [api, welcome, session]);

  /** A line the chat writes itself, such as the `/help` reply. */
  const say = useCallback((kind: SystemKind, message = '') => {
    seq.current += 1;
    dispatch({
      type: 'line',
      chatOpen: open.current,
      line: {
        id: `local-${seq.current}`,
        address: SYSTEM_ADDRESS,
        message,
        timestamp: Date.now(),
        kind,
      },
    });
  }, []);

  return {
    feed,
    profiles,
    own,
    say,
    markRead: () => dispatch({ type: 'read' }),
  };
}
