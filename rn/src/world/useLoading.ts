import { useEffect, useReducer } from 'react';
import type { HudApi } from '../hud/hudApi';
import type { State } from '../core/native';
import { initialLoading, loadingReducer, SLOW_AFTER_MS } from './loadingModel';

/** Loading phase and progress for the cover. It follows the core: `InWorld` uncovers the world,
 * `Loading` covers it again when the engine loads inside it (a teleport, a portal, a reload). */
export function useLoading(api: HudApi, coreState: State['tag']) {
  const [state, dispatch] = useReducer(loadingReducer, initialLoading);

  useEffect(
    () =>
      api.subscribe(event => {
        if (event.type === 'loading_progress') {
          dispatch({ type: 'progress', data: event.data });
        }
      }),
    [api],
  );

  useEffect(() => {
    if (coreState === 'InWorld') {
      dispatch({ type: 'finished' });
    } else if (coreState === 'Loading') {
      dispatch({ type: 'restart' });
    }
  }, [coreState]);

  useEffect(() => {
    if (state.phase !== 'loading') {
      return undefined;
    }
    const timer = setTimeout(() => dispatch({ type: 'slow' }), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [state.phase]);

  return { state, dispatch };
}
