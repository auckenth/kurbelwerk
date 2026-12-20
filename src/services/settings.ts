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
  /** FTP was loaded from intervals.icu */
  ftpSynced: boolean;
  fields: string[];
  mode: Mode;
  defaultCadence: number;
  demo: boolean;
  /** Code of the chosen language or 'auto' */
  language: string;
  version: number;
}

const defaults: Settings = {
  icuKey: '', stravaId: '', stravaSecret: '', strava: null, trainer: null, heart: null,
  ftp: 200, ftpSynced: false, fields: ['power', 'cadence', 'hr', 'dfa', 'interval', 'tss'],
  mode: 'ERG', defaultCadence: 90, demo: false, language: 'auto', version: 3,
};

/** Simulated sensors and sample plan, only during development via http://localhost:5173/?demo */
const demo = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');

const KEY = 'settings';
const load = (): Settings => {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Settings> | null;
    // Version 2 adds the DFA α1 field to an existing selection.
    if (stored?.fields && !stored.version && !stored.fields.includes('dfa') && stored.fields.length < 8) {
      const at = stored.fields.indexOf('hr') + 1;
      stored.fields.splice(at || stored.fields.length, 0, 'dfa');
    }
    // Up to version 2, torque mode was called SIM.
    if (stored && stored.mode !== 'ERG') stored.mode = 'TORQUE';
    return { ...defaults, ...stored, version: defaults.version, demo };
  } catch { return { ...defaults, demo }; }
};
export const settings: Settings = load();
export function saveSettings(patch: Partial<Settings>) {
  Object.assign(settings, patch);
  localStorage.setItem(KEY, JSON.stringify(settings));
}
