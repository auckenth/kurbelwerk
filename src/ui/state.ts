import { useEffect, useReducer } from 'preact/hooks';
import { App } from '@capacitor/app';
import { Capacitor, SystemBars } from '@capacitor/core';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { Role, DeviceRef, SensorHub } from '../ble/hub';
import { Runner } from '../core/runner';
import type { Workout } from '../core/workout';
import { demoPlan } from '../services/demo';
import { explain } from '../services/http';
import { cachedPlan, fetchFtp, fetchPlan, Plan } from '../services/intervals';
import { deleteRide, initialUploads, loadRides, Ride, saveRide, uploadAll } from '../services/rides';
import { saveSettings, settings } from '../services/settings';
import { listenForLogin } from '../services/strava';

export type Screen = { name: 'home' } | { name: 'cockpit' } | { name: 'ride'; id: string } | { name: 'rides' } | { name: 'settings' };

export const hub = new SensorHub();

export const state = {
  screen: { name: 'home' } as Screen,
  plan: null as Plan | null,
  loading: false,
  planError: null as string | null,
  stravaError: null as string | null,
  rides: [] as Ride[],
  runner: null as Runner | null,
  /** Laufende Fahrt, wie sie zuletzt gesichert wurde */
  current: null as Ride | null,
  askEnd: false,
};

const listeners = new Set<() => void>();
export const changed = () => listeners.forEach(f => f());
export function useApp() {
  const [, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { const f = () => force(undefined as never); listeners.add(f); return () => { listeners.delete(f); }; }, []);
  return state;
}

export function go(screen: Screen) {
  state.screen = screen;
  changed();
  if (screen.name === 'home') void refresh();
}

export async function refresh() {
  if (settings.demo) { state.plan = demoPlan(); state.planError = null; changed(); return; }
  if (!settings.icuKey || state.loading) return;
  state.loading = true;
  changed();
  try {
    const ftp = await fetchFtp();
    state.plan = await fetchPlan(ftp);
    state.planError = null;
  } catch (e) { state.planError = explain(e, 'intervals.icu'); }
  state.loading = false;
  changed();
}

export function connect(role: Role, device: DeviceRef) {
  saveSettings(role === 'trainer' ? { trainer: device } : { heart: device });
  void hub.connect(role, device);
}
export function forget(role: Role) {
  saveSettings(role === 'trainer' ? { trainer: null } : { heart: null });
  void hub.disconnect(role);
}

let lastSave = 0;

export function openWorkout(w: Workout) {
  const runner = new Runner(w, settings.ftp, hub, settings.mode, settings);
  state.runner = runner;
  state.current = null;
  lastSave = 0;
  runner.onTick = () => {
    const s = runner.session;
    if (s.phase !== 'ended' && s.samples.length && Date.now() - lastSave > 15000) {
      lastSave = Date.now();
      void saveRide(snapshot(runner, false)).catch(() => {});
    }
    changed();
  };
  void KeepAwake.keepAwake().catch(() => {});
  state.screen = { name: 'cockpit' };
  changed();
}

function snapshot(r: Runner, finished: boolean): Ride {
  const s = r.session;
  state.current ??= {
    id: crypto.randomUUID(), name: r.workout.name, eventId: r.workout.eventId, start: s.samples[0].ts,
    ftp: s.baseFtp, demo: hub.demo, finished: false, samples: s.samples, laps: s.laps, rr: r.rr, uploads: initialUploads(hub.demo),
  };
  state.current.finished = finished;
  return state.current;
}

function leaveCockpit() {
  state.runner?.stop();
  state.runner = null;
  state.askEnd = false;
  void KeepAwake.allowSleep().catch(() => {});
}

/** Beendet die Einheit, sichert sie und lädt sie hoch. */
export async function finishRide() {
  const r = state.runner;
  if (!r) return;
  leaveCockpit();
  if (!r.session.samples.length) { go({ name: 'home' }); return; }
  const ride = snapshot(r, true);
  state.rides = [ride, ...state.rides.filter(x => x.id !== ride.id)];
  state.current = null;
  go({ name: 'ride', id: ride.id });
  await saveRide(ride).catch(() => {});
  await uploadAll(ride, changed);
}

export async function discardRide() {
  const id = state.current?.id;
  leaveCockpit();
  state.current = null;
  if (id) await removeRide(id);
  go({ name: 'home' });
}

export async function removeRide(id: string) {
  state.rides = state.rides.filter(r => r.id !== id);
  changed();
  await deleteRide(id).catch(() => {});
}

/** Nach einem Absturz liegen gebliebene Fahrt abschließen */
export async function completeRide(ride: Ride) {
  ride.finished = true;
  go({ name: 'ride', id: ride.id });
  await saveRide(ride).catch(() => {});
  await uploadAll(ride, changed);
}

function retryUploads() {
  for (const r of state.rides) if (r.finished) void uploadAll(r, changed);
}

export function boot() {
  hub.onChange = changed;
  if (Capacitor.isNativePlatform()) void SystemBars.hide().catch(() => {});
  state.plan = settings.demo ? null : cachedPlan();
  void refresh();
  if (settings.demo) hub.startDemo();
  else {
    if (settings.trainer) void hub.connect('trainer', settings.trainer);
    if (settings.heart) void hub.connect('heart', settings.heart);
  }
  void loadRides().then(r => { state.rides = r; changed(); retryUploads(); }).catch(() => {});
  window.addEventListener('online', retryUploads);
  listenForLogin(e => { state.stravaError = e ? explain(e, 'Strava') : null; changed(); });
  void App.addListener('resume', () => { if (state.screen.name === 'home') void refresh(); });
  void App.addListener('backButton', () => {
    if (state.screen.name === 'cockpit') { state.askEnd = !state.askEnd; changed(); }
    else if (state.screen.name === 'home') void App.minimizeApp();
    else go({ name: 'home' });
  });
}
