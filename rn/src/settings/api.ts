import type { BugReport } from '../menu/types';
import { createCoreSettingsApi } from './coreApi';
import type {
  AccountInfo,
  SettingKey,
  SettingsEnv,
  SettingsValues,
  VersionInfo,
} from './keys';

export type DevAction = 'test_notification' | 'connect_websocket';

/** What the Settings screens need from the engine. */
export interface SettingsApi {
  getAll(): Promise<SettingsValues>;
  /** `commit` false applies the value without persisting it (sliders while dragging). */
  set<K extends SettingKey>(
    key: K,
    value: SettingsValues[K],
    commit?: boolean,
  ): Promise<void>;
  getEnv(): Promise<SettingsEnv>;
  getAccount(): Promise<AccountInfo>;
  /** Bytes in the cache folder. */
  getCacheSize(): Promise<number>;
  clearCache(): Promise<void>;
  getVersion(): Promise<VersionInfo>;
  copyText(text: string): Promise<void>;
  /** A guest that has not added an email yet: the Account section offers to add one. */
  needsEmail(): Promise<boolean>;
  /** Opens the flow that adds an email to the guest account. */
  startEmailUpgrade(): Promise<void>;
  signOut(): Promise<void>;
  /** `deleted`: a guest was removed from the device; otherwise the server got a deletion request. */
  deleteAccount(): Promise<{ ok: boolean; deleted?: boolean; error?: string }>;
  /** A world capture for a bug report exists only while in a world. */
  canCaptureScreenshot(): boolean;
  captureScreenshot(): Promise<string>;
  submitBugReport(report: BugReport): Promise<void>;
  openReportContent(): Promise<void>;
  devAction(action: DevAction): Promise<void>;
  /** Engine-driven changes (profile picked by dynamic graphics, scene locks) call the listener. */
  subscribe(listener: () => void): () => void;
}

let active: SettingsApi | null = null;

export function setSettingsApi(api: SettingsApi | null): void {
  active = api;
}

/** The registered implementation, else the core's (the native binding, or its mock without the engine). */
export function getSettingsApi(): SettingsApi {
  if (!active) {
    active = createCoreSettingsApi();
  }
  return active;
}
