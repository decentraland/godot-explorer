import { useEffect, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { core } from '../core';
import { Place } from '../discover/api';
import { useCoreState } from '../core/useCoreState';
import { useFtueEntry } from '../ftue/useFtueEntry';
import { setOrientation } from '../platform/orientation';
import { getHudApi } from '../hud/activeApi';
import { Hud } from '../hud/Hud';
import { VersionFps } from '../hud/VersionFps';
import { enterPlace } from './enterPlace';
import { LoadingCover } from './LoadingCover';
import { useLoading } from './useLoading';
import { useLoadingPlace } from './useLoadingPlace';

/**
 * The world as RN sees it: Godot draws the 3D scene under this view. The loading cover hides the
 * boot, then the HUD takes over; joystick, gamepad, scene UI and camera look stay native.
 */
export function WorldScreen({
  place,
  onLeave,
}: {
  place: Place;
  onLeave: () => void;
}) {
  const coreState = useCoreState();
  const { state, dispatch } = useLoading(getHudApi(), coreState.tag);
  useFtueEntry(state.phase === 'finished');
  // Once arrived, the HUD stays mounted under the cover of a load inside the world: it holds the
  // chat history and the UI the player hid.
  const [arrived, setArrived] = useState(false);
  // A load inside the world goes where the engine took the player, which need not be `place`.
  const [coverPlace, setCoverPlace] = useState<Place | undefined>(place);
  const loadingPlace = useLoadingPlace(
    arrived && coreState.tag === 'Loading'
      ? coreState.inner.destination
      : undefined,
  );

  useEffect(() => {
    if (coreState.tag === 'InWorld') {
      setArrived(true);
    } else if (coreState.tag === 'Loading' && arrived) {
      setCoverPlace(undefined);
      // A field still focused when the load starts (a scene's teleport while typing) is under the
      // cover now.
      Keyboard.dismiss();
    }
  }, [coreState.tag, arrived]);

  useEffect(() => {
    if (loadingPlace) {
      setCoverPlace(loadingPlace);
    }
  }, [loadingPlace]);

  useEffect(() => {
    setOrientation('landscape');
    return () => setOrientation('portrait');
  }, []);

  // The place could not be asked about (no network): the cover offers to try again.
  const unreachable =
    coreState.tag === 'Loading' && coreState.inner.unreachable;
  useEffect(() => {
    if (unreachable) {
      dispatch({ type: 'failed' });
    }
  }, [unreachable, dispatch]);

  const reload = () => {
    dispatch({ type: 'restart' });
    if (arrived && coreState.tag === 'Loading') {
      core().enterWorld(coreState.inner.destination);
    } else {
      enterPlace(place);
    }
  };

  const hud = state.phase === 'finished' || arrived;
  return (
    <View style={styles.root} pointerEvents="box-none">
      {hud && <Hud />}
      {hud && <VersionFps />}
      <LoadingCover
        place={coverPlace}
        phase={state.phase}
        progress={state.progress}
        onClose={onLeave}
        onReload={reload}
        onStartAnyway={() => dispatch({ type: 'dismiss' })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, backgroundColor: 'transparent' },
});
