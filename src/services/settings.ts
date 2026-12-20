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
  defaultCadence: number;
  demo: boolean;
  version: number;
}

const defaults: Settings = {
  icuKey: '', stravaId: '', stravaSecret: '', strava: null, trainer: null, heart: null,
  ftp: 200, ftpSynced: false, fields: ['power', 'cadence', 'hr', 'dfa', 'interval', 'tss'],
  mode: 'ERG', defaultCadence: 90, demo: false, version: 3,
};

/** Simulierte Sensoren und Beispielplan, nur beim Entwickeln über http://localhost:5173/?demo */
const demo = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');

const KEY = 'settings';
const load = (): Settings => {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Settings> | null;
    // Version 2 bringt das Feld DFA α1 in eine bestehende Auswahl ein.
    if (stored?.fields && !stored.version && !stored.fields.includes('dfa') && stored.fields.length < 8) {
      const at = stored.fields.indexOf('hr') + 1;
      stored.fields.splice(at || stored.fields.length, 0, 'dfa');
    }
    // Bis Version 2 hieß der Drehmoment-Modus SIM.
    if (stored && stored.mode !== 'ERG') stored.mode = 'TORQUE';
    return { ...defaults, ...stored, version: defaults.version, demo };
  } catch { return { ...defaults, demo }; }
};
export const settings: Settings = load();
export function saveSettings(patch: Partial<Settings>) {
  Object.assign(settings, patch);
  localStorage.setItem(KEY, JSON.stringify(settings));
}
