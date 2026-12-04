/**
 * The social service's real-time stream (`/v1/stream`, social-service-ea
 * `docs/websocket-stream-protocol.md`): one WebSocket of JSON text frames carrying every
 * subscription. The upgrade request is signed, and the server answers `ready` once it accepted it.
 */
import type { Signer } from './api';

export type StreamName =
  | 'friendship_updates'
  | 'friend_connectivity_updates'
  | 'block_updates';

const STREAMS: StreamName[] = [
  'friendship_updates',
  'friend_connectivity_updates',
  'block_updates',
];

const CONNECT_TIMEOUT_MS = 10_000;
const PING_INTERVAL_MS = 30_000;
/** Nothing received for this long, not even the pong of a ping, means the socket is dead. */
const STALE_MS = 75_000;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 60_000;

export type SocketLike = {
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  send(data: string): void;
  close(): void;
};

export type SocketFactory = (
  url: string,
  headers: Record<string, string>,
) => SocketLike;

/** React Native's WebSocket takes headers as a third argument; the browser's does not. */
const nativeSocket: SocketFactory = (url, headers) =>
  new (WebSocket as unknown as new (
    url: string,
    protocols: null,
    options: { headers: Record<string, string> },
  ) => SocketLike)(url, null, { headers });

type ServerMessage = {
  type?: string;
  id?: string;
  stream?: string;
  data?: unknown;
  code?: string;
  message?: string;
};

export type StreamOptions = {
  url: () => string;
  sign: Signer;
  onEvent: (stream: StreamName, data: unknown) => void;
  /** Called each time the server accepted the connection and the subscriptions are sent. */
  onLive: () => void;
  socket?: SocketFactory;
  now?: () => number;
};

export function createSocialStream({
  url,
  sign,
  onEvent,
  onLive,
  socket: open = nativeSocket,
  now = Date.now,
}: StreamOptions) {
  let running = false;
  /** Bumped by `stop`, so a connect still waiting for its signature never opens a socket. */
  let generation = 0;
  let current: SocketLike | null = null;
  let subscriptions = new Map<string, StreamName>();
  let failures = 0;
  let nextId = 1;
  let lastReceived = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let connectTimer: ReturnType<typeof setTimeout> | undefined;
  let pingTimer: ReturnType<typeof setInterval> | undefined;

  const send = (ws: SocketLike, message: object) =>
    ws.send(JSON.stringify(message));

  function clearConnectionTimers() {
    clearTimeout(connectTimer);
    clearInterval(pingTimer);
  }

  function detach(ws: SocketLike) {
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    try {
      ws.close();
    } catch {}
  }

  function retry() {
    if (!running) {
      return;
    }
    const delay = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** failures);
    failures += 1;
    retryTimer = setTimeout(connect, delay);
  }

  function drop(ws: SocketLike) {
    if (ws !== current) {
      return;
    }
    current = null;
    subscriptions = new Map();
    clearConnectionTimers();
    detach(ws);
    retry();
  }

  function handle(ws: SocketLike, message: ServerMessage) {
    switch (message.type) {
      case 'ready':
        if (subscriptions.size > 0) {
          break;
        }
        clearTimeout(connectTimer);
        for (const stream of STREAMS) {
          const id = `${stream}-${nextId++}`;
          subscriptions.set(id, stream);
          send(ws, { type: 'subscribe', id, stream });
        }
        pingTimer = setInterval(() => {
          if (now() - lastReceived > STALE_MS) {
            drop(ws);
          } else {
            send(ws, { type: 'ping' });
          }
        }, PING_INTERVAL_MS);
        onLive();
        break;
      case 'pong':
        // The connection outlived a ping interval: a flapping server keeps growing the backoff.
        failures = 0;
        break;
      case 'event':
        if (message.id && subscriptions.get(message.id) === message.stream) {
          onEvent(message.stream as StreamName, message.data);
        }
        break;
      case 'end':
      case 'error':
        // A subscription that ended or failed, or the whole connection, is restored by connecting again.
        if (!message.id || subscriptions.has(message.id)) {
          drop(ws);
        }
        break;
    }
  }

  async function connect() {
    if (!running || current) {
      return;
    }
    const mine = generation;
    let headers: Record<string, string>;
    try {
      headers = await sign('get', url());
    } catch {
      if (mine === generation) {
        retry();
      }
      return;
    }
    if (!running || mine !== generation || current) {
      return;
    }
    const ws = open(url(), headers);
    current = ws;
    lastReceived = now();
    connectTimer = setTimeout(() => drop(ws), CONNECT_TIMEOUT_MS);
    ws.onmessage = event => {
      if (ws !== current) {
        return;
      }
      lastReceived = now();
      try {
        handle(ws, JSON.parse(String(event.data)) as ServerMessage);
      } catch {}
    };
    ws.onclose = () => drop(ws);
    ws.onerror = () => drop(ws);
  }

  return {
    start() {
      if (running) {
        return;
      }
      running = true;
      failures = 0;
      connect();
    },
    stop() {
      running = false;
      generation += 1;
      clearTimeout(retryTimer);
      clearConnectionTimers();
      subscriptions = new Map();
      if (current) {
        const ws = current;
        current = null;
        detach(ws);
      }
    },
  };
}

export type SocialStream = ReturnType<typeof createSocialStream>;
