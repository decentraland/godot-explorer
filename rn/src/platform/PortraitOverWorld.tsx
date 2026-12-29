import { ReactNode, useEffect, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { BrandBackground } from '@dcl/ui-native';
import { core } from '../core';
import { Control } from '../core/native';
import { setOrientation } from './orientation';

let covers = 0;
const listeners = new Set<() => void>();

function cover(): () => void {
  if (covers++ === 0) {
    setOrientation('portrait');
    core().control(new Control.WorldCovered({ covered: true }));
    listeners.forEach(listener => listener());
  }
  return () => {
    if (--covers === 0) {
      core().control(new Control.WorldCovered({ covered: false }));
      setOrientation('landscape');
      listeners.forEach(listener => listener());
    }
  };
}

/** True while a portrait flow covers the world: the HUD and the drawer step aside, not unmounted. */
export function useWorldCovered(): boolean {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => covers > 0,
  );
}

/**
 * A portrait flow over the live world (Add Email, Report bug): the phone turns to portrait, the
 * engine stops drawing the world, and the player sees only the brand background and the flow.
 * Unmounting it, however the flow ends, gives the landscape world back.
 */
export function PortraitOverWorld({ children }: { children: ReactNode }) {
  useEffect(cover, []);
  return (
    <View style={StyleSheet.absoluteFill}>
      <BrandBackground glow />
      {children}
    </View>
  );
}
