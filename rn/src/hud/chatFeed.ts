import type { ChatLine } from './types';

export const MAX_HISTORY = 200;

export type ChatFeed = { lines: ChatLine[]; unread: number };

export const initialChatFeed: ChatFeed = { lines: [], unread: 0 };

export type ChatFeedAction =
  | { type: 'line'; line: ChatLine; chatOpen: boolean }
  | { type: 'read' }
  | { type: 'filter'; hidden: (address: string) => boolean }
  | { type: 'unread'; count: number };

export function chatFeedReducer(
  state: ChatFeed,
  action: ChatFeedAction,
): ChatFeed {
  switch (action.type) {
    case 'line':
      return {
        lines: [...state.lines, action.line].slice(-MAX_HISTORY),
        unread: action.chatOpen ? state.unread : state.unread + 1,
      };
    case 'filter': {
      let unread = state.unread;
      const lines = state.lines.filter((line, i) => {
        if (!action.hidden(line.address)) return true;
        if (i >= state.lines.length - state.unread) unread--;
        return false;
      });
      return lines.length === state.lines.length ? state : { lines, unread };
    }
    case 'read':
      return state.unread ? { ...state, unread: 0 } : state;
    case 'unread':
      return { ...state, unread: action.count };
  }
}
