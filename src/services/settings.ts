import type { DeviceRef } from '../ble/hub';
import type { Mode } from '../core/control';

export interface StravaAuth { access: string; refresh: string; expires: number; athlete?: string }

export interface Settings {
  icuKey: string;
  stravaId: string;
  stravaSecret: string;
  strava: StravaAuth | null;
  trainer: DeviceRef | null;
  heart: DeviceRef | null;
  ftp: number;
  /** FTP wurde von intervals.icu geladen */
  ftpSynced: boolean;
  fields: string[];
  mode: Mode;
  simMethod: 'grade' | 'power';
  defaultCadence: number;
  demo: boolean;
}

const defaults: Settings = {
  icuKey: '', stravaId: '', stravaSecret: '', strava: null, trainer: null, heart: null,
  ftp: 200, ftpSynced: false, fields: ['power', 'cadence', 'hr', 'interval', 'tss'],
  mode: 'ERG', simMethod: 'grade', defaultCadence: 90, demo: false,
};

const KEY = 'settings';
const load = (): Settings => {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...defaults }; }
};
export const settings: Settings = load();
export function saveSettings(patch: Partial<Settings>) {
  Object.assign(settings, patch);
  localStorage.setItem(KEY, JSON.stringify(settings));
}
