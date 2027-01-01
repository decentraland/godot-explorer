/** The engine normally answers on the next frame; its own 5 s timeout must never delay the form. */
export const CAPTURE_CAP_MS = 600;

/** The world frame, or `null` if the capture fails or takes longer than the cap: a late one is
 * dropped, never added under a form the player is already typing in. */
export function captureWithin(
  capture: () => Promise<string>,
  capMs = CAPTURE_CAP_MS,
): Promise<string | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), capMs);
    capture().then(
      uri => {
        clearTimeout(timer);
        resolve(uri);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}
