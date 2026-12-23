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
import { canResume, deleteRide, initialUploads, loadRides, retryPending, Ride, saveRide, scheduleUploads, uploadAll } from '../services/rides';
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
  /** Current ride as it was last saved */
  current: null as Ride | null,
  askEnd: false,
  /** First week shown in the calendar, 0 = current */
  week: 0,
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
  lastAttempt = Date.now();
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
  start(new Runner(w, settings.ftp, hub, settings.mode, settings), null);
}

/** Continues a ride that was left behind after a crash, at the last saved position. */
export function resumeRide(ride: Ride) {
  if (!canResume(ride)) return;
  const { workout, progress } = ride.resume!;
  start(new Runner(workout, ride.ftp, hub, settings.mode, settings, { progress, samples: ride.samples, rr: ride.rr }), ride);
}

function start(runner: Runner, ride: Ride | null) {
  state.runner = runner;
  state.current = ride;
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
  const { samples, laps } = s;
  Object.assign(state.current, { finished, samples, laps, rr: r.rr });
  if (finished) delete state.current.resume;
  else state.current.resume = { workout: r.workout, progress: s.progress() };
  return state.current;
}

function leaveCockpit() {
  state.runner?.stop();
  state.runner = null;
  state.askEnd = false;
  void KeepAwake.allowSleep().catch(() => {});
}

/** Ends the workout, saves it and uploads it. */
export async function finishRide() {
  const r = state.runner;
  if (!r) return;
  leaveCockpit();
  if (!r.session.samples.length) { go({ name: 'home' }); return; }
  const ride = snapshot(r, true);
  scheduleUploads(ride);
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

/** Complete a ride that was left behind after a crash */
export async function completeRide(ride: Ride) {
  ride.finished = true;
  delete ride.resume;
  scheduleUploads(ride);
  go({ name: 'ride', id: ride.id });
  await saveRide(ride).catch(() => {});
  await uploadAll(ride, changed);
}

function retryUploads() {
  for (const r of state.rides) if (r.finished) void retryPending(r, changed);
}

const PLAN_MAX_AGE = 10 * 60_000;
let lastAttempt = 0;
/** Catches up on plan and uploads as soon as possible, without anyone having to tap. */
function catchUp() {
  if (state.runner) return;
  retryUploads();
  const stale = !state.plan || state.planError || Date.now() - state.plan.fetchedAt > PLAN_MAX_AGE;
  if (stale && Date.now() - lastAttempt > 20_000) void refresh();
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
  void loadRides().then(stored => {
    // Keep rides that were finished in the meantime
    state.rides = [...state.rides, ...stored.filter(r => r.id !== state.current?.id && !state.rides.some(x => x.id === r.id))]; changed(); retryUploads(); }).catch(() => {});
  window.addEventListener('online', catchUp);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') catchUp(); });
  setInterval(catchUp, 30_000);
  listenForLogin(e => { state.stravaError = e ? explain(e, 'Strava') : null; changed(); });
  void App.addListener('resume', catchUp);
  void App.addListener('backButton', () => {
    if (state.screen.name === 'cockpit') { state.askEnd = !state.askEnd; changed(); }
    else if (state.screen.name === 'home') void App.minimizeApp();
    else go({ name: 'home' });
  });
}
