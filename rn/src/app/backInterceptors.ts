// RN runs the most recently registered hardware-back listener first, and a provider re-registers its own
// on every state change, after its children's effects: it would always run ahead of a sheet. Whoever
// owns back for the screens (the nav stack, the menu) asks these first.
const interceptors: Array<() => boolean> = [];

/** Takes back while mounted, ahead of the screens' own handler; returns the unregister function. */
export function interceptBack(handler: () => boolean): () => void {
  interceptors.push(handler);
  return () => {
    interceptors.splice(interceptors.indexOf(handler), 1);
  };
}

/** True when an interceptor took the press (the last one registered asks first). */
export function backIntercepted(): boolean {
  for (let i = interceptors.length - 1; i >= 0; i--) {
    if (interceptors[i]()) {
      return true;
    }
  }
  return false;
}
