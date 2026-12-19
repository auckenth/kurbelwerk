import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mem = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
});

interface Req { url: string; method: string; headers: Record<string, string>; data: any; dataType?: string }
const calls: Req[] = [];
let respond: (r: Req) => { status: number; data: unknown };
vi.mock('@capacitor/core', async orig => ({
  ...(await orig<object>()),
  CapacitorHttp: { request: async (r: Req) => { calls.push(r); return respond(r); } },
}));

const { saveSettings, settings } = await import('../src/services/settings');
const { initialUploads, loadRides, saveRide, upload, uploadAll } = await import('../src/services/rides');
const { fetchPlan, fetchFtp } = await import('../src/services/intervals');

const ride = () => ({
  id: 'r1', name: 'Test', eventId: 42, start: 1_760_000_000, ftp: 250, demo: false, finished: true, laps: [], rr: [] as [number, number][],
  samples: Array.from({ length: 60 }, (_, i) => ({ ts: 1_760_000_000 + i, power: 200, cadence: 90, hr: 140, speed: 9, target: 200 })),
  uploads: initialUploads(false),
});
const hour = () => Date.now() / 1000 + 3600;

beforeEach(() => {
  calls.length = 0;
  saveSettings({ icuKey: 'key', stravaId: '1', stravaSecret: 's', strava: { access: 'a', refresh: 'r', expires: hour() } });
  vi.useFakeTimers({ toFake: ['setTimeout'], shouldAdvanceTime: true, advanceTimeDelta: 2000 });
});

describe('Hochladen', () => {
  it('lädt zu beiden Diensten hoch und ordnet die geplante Einheit zu', async () => {
    let polls = 0;
    respond = r => r.url.includes('intervals.icu') ? { status: 200, data: { id: 'i99' } }
      : r.method === 'POST' ? { status: 201, data: { id: 7, id_str: '7', error: null, activity_id: null } }
        : { status: 200, data: { id: 7, error: null, activity_id: ++polls > 1 ? 123456 : null } };
    const r = ride();
    await uploadAll(r, () => {});
    expect(r.uploads.intervals).toEqual({ state: 'done', url: 'https://intervals.icu/activities/i99' });
    expect(r.uploads.strava).toEqual({ state: 'done', url: 'https://www.strava.com/activities/123456' });
    const icu = calls.find(c => c.url.includes('intervals.icu'))!;
    expect(icu.url).toContain('paired_event_id=42');
    expect(icu.headers.Authorization).toBe('Basic ' + btoa('API_KEY:key'));
    expect(atob(icu.data[0].value).slice(8, 12)).toBe('.FIT');
    expect((await loadRides())[0].uploads.strava.state).toBe('done');
  });

  it('lädt nach einem Abbruch der Strava-Abfrage nicht doppelt hoch', async () => {
    respond = r => { if (r.method === 'POST') return { status: 201, data: { id: 7, id_str: '7', error: null, activity_id: null } }; throw new Error('offline'); };
    const r = ride();
    await upload(r, 'strava', () => {});
    expect(r.uploads.strava).toMatchObject({ state: 'error', uploadId: '7' });
    respond = () => ({ status: 200, data: { id: 7, error: null, activity_id: 555555 } });
    await upload(r, 'strava', () => {});
    expect(r.uploads.strava.state).toBe('done');
    expect(calls.filter(c => c.method === 'POST').length).toBe(1);
  });

  it('erkennt Duplikate bei Strava als erledigt', async () => {
    respond = r => r.method === 'POST' ? { status: 201, data: { id: 8, error: null, activity_id: null } }
      : { status: 200, data: { id: 8, error: 'x.fit duplicate of activity 21234316', activity_id: null } };
    const r = ride();
    await upload(r, 'strava', () => {});
    expect(r.uploads.strava.url).toContain('21234316');
  });

  it('erneuert ein abgelaufenes Strava-Token und speichert das neue', async () => {
    saveSettings({ strava: { access: 'alt', refresh: 'r1', expires: 0 } });
    respond = r => r.url.endsWith('/oauth/token') ? { status: 200, data: { access_token: 'neu', refresh_token: 'r2', expires_at: hour() } }
      : r.method === 'POST' ? { status: 201, data: { id: 9, error: null, activity_id: null } } : { status: 200, data: { id: 9, error: null, activity_id: 777777 } };
    await upload(ride(), 'strava', () => {});
    expect(settings.strava).toMatchObject({ access: 'neu', refresh: 'r2' });
    expect(calls[1].headers.Authorization).toBe('Bearer neu');
  });

  it('behält die Fahrt bei Fehlern und meldet falsche Zugangsdaten', async () => {
    respond = () => ({ status: 401, data: '' });
    const r = ride();
    await saveRide(r);
    await upload(r, 'intervals', () => {});
    expect(r.uploads.intervals.error).toContain('Zugangsdaten');
    expect((await loadRides())[0].samples.length).toBe(60);
  });
});

describe('intervals.icu', () => {
  it('lädt FTP und nur steuerbare Radeinheiten', async () => {
    respond = r => r.url.includes('sport-settings') ? { status: 200, data: { ftp: 270, indoor_ftp: 260 } } : { status: 200, data: [
      { id: 1, type: 'Ride', name: 'A', start_date_local: '2026-12-19T00:00:00', workout_doc: { ftp: 260, steps: [{ duration: 60, power: { value: 50, units: '%ftp' } }] } },
      { id: 2, type: 'Run', name: 'B', start_date_local: '2026-12-19T00:00:00', workout_doc: { steps: [{ duration: 60 }] } },
      { id: 3, type: 'VirtualRide', name: 'C', start_date_local: '2026-12-20T00:00:00' },
    ] };
    expect(await fetchFtp()).toBe(260);
    const p = await fetchPlan(260);
    expect(p.workouts.map(w => w.name)).toEqual(['A']);
    expect(p.unstructured.map(w => w.name)).toEqual(['C']);
  });
});
