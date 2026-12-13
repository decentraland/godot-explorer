import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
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
  const coreState = useCoreState().tag;
  const { state, dispatch } = useLoading(getHudApi(), coreState);
  useFtueEntry(state.phase === 'finished');
  // A load inside the world goes where the engine took the player, which need not be `place`.
  const [coverPlace, setCoverPlace] = useState<Place | undefined>(place);
  const arrived = useRef(false);

  useEffect(() => {
    if (coreState === 'InWorld') {
      arrived.current = true;
    } else if (coreState === 'Loading' && arrived.current) {
      setCoverPlace(undefined);
    }
  }, [coreState]);

  useEffect(() => {
    setOrientation('landscape');
    return () => setOrientation('portrait');
  }, []);

  const reload = () => {
    dispatch({ type: 'restart' });
    enterPlace(place);
  };

  return (
    <View style={styles.root} pointerEvents="box-none">
      {state.phase === 'finished' && <Hud />}
      {state.phase === 'finished' && <VersionFps />}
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
