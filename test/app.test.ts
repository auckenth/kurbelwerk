import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const mem = new Map<string, string>([['settings', JSON.stringify({ icuKey: 'key', mode: 'SIM', version: 2 })]]);
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k),
});
const onWindow = new Map<string, () => void>();
vi.stubGlobal('window', { addEventListener: (n: string, f: () => void) => onWindow.set(n, f) });
vi.stubGlobal('document', { addEventListener: () => {}, visibilityState: 'visible' });

const calls: string[] = [];
let offline = false;
vi.mock('@capacitor/app', () => ({ App: { addListener: async () => {}, minimizeApp: async () => {} } }));
vi.mock('@capacitor/browser', () => ({ Browser: {} }));
vi.mock('@capacitor-community/keep-awake', () => ({ KeepAwake: { keepAwake: async () => {}, allowSleep: async () => {} } }));
vi.mock('@capacitor-community/bluetooth-le', () => ({ BleClient: {} }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false }, SystemBars: {},
  CapacitorHttp: {
    request: async (r: { url: string; method: string }) => {
      calls.push(`${r.method} ${r.url}`);
      if (offline) throw new Error('offline');
      if (r.method === 'POST') return { status: 200, data: { id: 'i1' } };
      if (r.url.includes('sport-settings')) return { status: 200, data: { ftp: 311 } };
      return { status: 200, data: [{ id: 5, type: 'VirtualRide', name: 'Test', start_date_local: '2026-12-19T00:00:00', workout_doc: { ftp: 311, steps: [{ duration: 600, power: { value: 60, units: '%ftp' } }] } }] };
    },
  },
}));

const app = await import('../src/ui/state');
const { settings } = await import('../src/services/settings');
const posts = () => calls.filter(c => c.startsWith('POST')).length;

function ride() {
  app.openWorkout(app.state.plan!.workouts[0]);
  const s = app.state.runner!.session;
  s.ride();
  for (let i = 0; i < 30; i++) s.tick({ ts: 1_760_000_000 + i, power: 180, cadence: 85, hr: 120, speed: 9 });
}

describe('Without user action', () => {
  beforeAll(() => app.boot());

  it('migrates old settings to torque mode', () => expect(settings.mode).toBe('TORQUE'));

  it('loads the plan on startup', async () => {
    await vi.waitFor(() => expect(app.state.plan?.workouts.length).toBe(1));
    expect(settings.ftp).toBe(311);
  });

  it('uploads the ride right after it ends', async () => {
    ride();
    await app.finishRide();
    // The catch-up mechanism may already have started the same ride; it is still uploaded only once.
    await vi.waitFor(() => expect(app.state.rides[0].uploads.intervals.state).toBe('done'));
    expect(posts()).toBe(1);
  });

  it('retries an upload that failed while offline', async () => {
    offline = true;
    ride();
    await app.finishRide();
    expect(app.state.rides[0].uploads.intervals).toMatchObject({ state: 'error', retry: true });
    offline = false;
    onWindow.get('online')!();
    await vi.waitFor(() => expect(app.state.rides[0].uploads.intervals.state).toBe('done'));
    expect(posts()).toBe(3);
  });

  it('continues a ride that was cut off as the same ride', async () => {
    const { loadRides } = await import('../src/services/rides');
    app.openWorkout(app.state.plan!.workouts[0]);
    const first = app.state.runner!, now = Math.floor(Date.now() / 1000);
    first.session.ride();
    for (let i = 0; i < 30; i++) first.session.tick({ ts: now - 60 + i, power: 180, cadence: 85, hr: 120, speed: 9 });
    first.onTick();
    const { id } = app.state.current!;
    await vi.waitFor(async () => expect((await loadRides()).some(r => r.id === id)).toBe(true));
    // Crash: only what was stored is left
    first.stop();
    const stored = (await loadRides()).find(r => r.id === id)!;
    app.state.rides = [stored, ...app.state.rides];
    app.resumeRide(stored);
    const s = app.state.runner!.session;
    expect([s.phase, s.elapsed, s.t]).toEqual(['paused', 30, 30]);
    s.ride();
    for (let i = 0; i < 10; i++) s.tick({ ts: now + i, power: 180, cadence: 85, hr: 120, speed: 9 });
    await app.finishRide();
    const same = app.state.rides.filter(r => r.id === id);
    expect(same.length).toBe(1);
    expect(same[0].samples.length).toBe(40);
    expect(same[0].resume).toBeUndefined();
  });
});
