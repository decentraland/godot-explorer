const REQUEST_TIMEOUT_MS = 15_000;

/**
 * `fetchImpl` that gives up after 15 s. React Native's Android stack never times a request out, and
 * one request that never answers would hold the friends loads behind it forever.
 */
export function timed(fetchImpl: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await fetchImpl(input, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
}
