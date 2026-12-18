import { NativeModules, Platform } from 'react-native';
import { core } from '../core';

export const defaults = {
  master: true,
  top_events: true,
  scene_reminders: true,
  social: true,
};
export type Category = keyof typeof defaults;
export type Preferences = typeof defaults;

type SettingsNative = {
  hasPermission(): Promise<boolean>;
  requestPermission(): Promise<boolean>;
  readPreferences(wallet: string): Promise<string | null>;
  savePreferences(wallet: string, json: string): Promise<void>;
  setActiveWallet?(wallet: string | null): void;
};

export function notificationSettings(): SettingsNative | undefined {
  return Platform.OS === 'ios'
    ? NativeModules.DclNotificationSettings
    : NativeModules.DclPush;
}

export function notificationWallet() {
  try {
    return core().address()?.toLowerCase() || null;
  } catch {
    return null;
  }
}

export async function readPreferences(
  native: SettingsNative,
  wallet: string,
): Promise<Preferences> {
  const json = await native.readPreferences(wallet);
  if (json === null) {
    return defaults;
  }
  const values = JSON.parse(json);
  if (!Object.keys(defaults).every(key => typeof values[key] === 'boolean')) {
    throw new Error('Invalid notification preferences');
  }
  return values;
}
