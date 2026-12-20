import { fromIntervals, IcuEvent, Workout } from '../core/workout';
import { T } from '../i18n';
import { http, UserError } from './http';
import { saveSettings, settings } from './settings';

const BASE = 'https://intervals.icu/api/v1/athlete/0';
const auth = () => {
  if (!settings.icuKey) throw new UserError(T.errors.noKey);
  return { Authorization: 'Basic ' + btoa(`API_KEY:${settings.icuKey}`) };
};

export const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const dayOffset = (n: number) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d;
};

/** Offset in days from today to the Monday of the week, week = 0 is the current one */
export const mondayOffset = (week: number) => -((new Date().getDay() + 6) % 7) + week * 7;
export const FIRST_WEEK = -1, LAST_WEEK = 5;

/** The indoor FTP takes precedence if it is set at intervals.icu. */
export async function fetchFtp(): Promise<number> {
  const s = await http<{ ftp?: number; indoor_ftp?: number }>(`${BASE}/sport-settings/Ride`, { headers: auth() });
  const ftp = s.indoor_ftp || s.ftp;
  if (!ftp) throw new UserError(T.errors.noFtp);
  saveSettings({ ftp, ftpSynced: true });
  return ftp;
}

export interface Plan {
  workouts: Workout[];
  /** Cycling workouts without a structure that can control the trainer */
  unstructured: { date: string; name: string }[];
  fetchedAt: number;
}

export async function fetchPlan(ftp: number): Promise<Plan> {
  const q = new URLSearchParams({
    oldest: localDate(dayOffset(mondayOffset(FIRST_WEEK))), newest: localDate(dayOffset(mondayOffset(LAST_WEEK) + 6)), category: 'WORKOUT', resolve: 'true',
  });
  const events = await http<IcuEvent[]>(`${BASE}/events?${q}`, { headers: auth() });
  const plan: Plan = { workouts: [], unstructured: [], fetchedAt: Date.now() };
  for (const ev of events) {
    if (!/ride|cycling/i.test(ev.type ?? '')) continue;
    const w = fromIntervals({ ...ev, name: ev.name || T.workout }, ftp);
    if (w) plan.workouts.push(w);
    else plan.unstructured.push({ date: ev.start_date_local.slice(0, 10), name: ev.name || T.workout });
  }
  localStorage.setItem('plan', JSON.stringify(plan));
  return plan;
}

export function cachedPlan(): Plan | null {
  try { return JSON.parse(localStorage.getItem('plan') ?? 'null'); } catch { return null; }
}

export async function uploadToIntervals(fit: Uint8Array, name: string, externalId: string, eventId?: number): Promise<string> {
  const q = new URLSearchParams({ name, external_id: externalId, device_name: 'Kurbelwerk' });
  if (eventId) q.set('paired_event_id', String(eventId));
  const r = await http<{ id?: string; activities?: { id: string }[] }>(`${BASE}/activities?${q}`, {
    method: 'POST', headers: auth(), parts: [{ key: 'file', file: fit, fileName: `${externalId}.fit` }],
  });
  const id = r.id ?? r.activities?.[0]?.id;
  return id ? `https://intervals.icu/activities/${id}` : 'https://intervals.icu';
}
