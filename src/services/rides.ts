import type { Lap, Progress, Sample } from '../core/session';
import type { Workout } from '../core/workout';
import { encodeFit } from './fit';
import { explain, HttpError, UserError } from './http';
import { uploadToIntervals } from './intervals';
import { settings } from './settings';
import { StillProcessing, StravaRejected, uploadToStrava } from './strava';

export type Service = 'intervals' | 'strava';
export const SERVICES: Service[] = ['intervals', 'strava'];
export const SERVICE_NAME: Record<Service, string> = { intervals: 'intervals.icu', strava: 'Strava' };

export interface UploadState {
  state: 'pending' | 'uploading' | 'done' | 'error' | 'off';
  url?: string;
  error?: string;
  uploadId?: string;
  /** Error for which an automatic retry makes sense (network, overload) */
  retry?: boolean;
}

export interface Ride {
  id: string;
  name: string;
  eventId?: number;
  /** Unix time in seconds */
  start: number;
  ftp: number;
  demo: boolean;
  /** false while riding; this way the ride can still be completed after a crash */
  finished: boolean;
  samples: Sample[];
  laps: Lap[];
  /** [Unix time in s, RR in ms] */
  rr: [number, number][];
  uploads: Record<Service, UploadState>;
  /** Only until the ride is finished: what is needed to continue it */
  resume?: { workout: Workout; progress: Progress };
}

/** After a longer break it would no longer be one ride. */
const RESUME_MAX_AGE_S = 6 * 3600;
export const canResume = (r: Ride) =>
  !r.finished && !!r.resume && r.samples.length > 0 && Date.now() / 1000 - r.samples[r.samples.length - 1].ts < RESUME_MAX_AGE_S;

let dbp: Promise<IDBDatabase> | null = null;
const open = () => (dbp ??= new Promise<IDBDatabase>((ok, fail) => {
  const r = indexedDB.open('kurbelwerk', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('rides', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { dbp = null; fail(r.error); };
}));
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const t = (await open()).transaction('rides', mode);
  const req = f(t.objectStore('rides'));
  return new Promise((ok, fail) => {
    t.oncomplete = () => ok(req.result);
    t.onabort = t.onerror = () => fail(t.error ?? req.error);
  });
}

export const saveRide = (r: Ride) => tx('readwrite', s => s.put(r));
export const deleteRide = (id: string) => tx('readwrite', s => s.delete(id));
export const loadRides = async () =>
  (await tx<Ride[]>('readonly', s => s.getAll())).sort((a, b) => b.start - a.start);

export const initialUploads = (demo: boolean): Ride['uploads'] => ({
  intervals: { state: demo || !settings.icuKey ? 'off' : 'pending' },
  strava: { state: demo || !settings.strava ? 'off' : 'pending' },
});

const busy = new Set<string>();

/** Uploads to one service. The ride stays stored locally until it is deleted. */
export async function upload(ride: Ride, service: Service, changed: () => void) {
  const key = `${ride.id}/${service}`;
  if (ride.demo || busy.has(key) || ride.uploads[service].state === 'done') return;
  busy.add(key);
  const previousId = ride.uploads[service].uploadId;
  const set = async (u: UploadState) => { ride.uploads[service] = u; changed(); await saveRide(ride); };
  try {
    await set({ state: 'uploading', uploadId: previousId });
    const fit = encodeFit(ride);
    const url = service === 'intervals'
      ? await uploadToIntervals(fit, ride.name, ride.id, ride.eventId)
      : await uploadToStrava(fit, ride.name, ride.id, previousId, id => set({ state: 'uploading', uploadId: id }));
    await set({ state: 'done', url });
  } catch (e) {
    const uploadId = e instanceof StravaRejected ? undefined : ride.uploads[service].uploadId;
    await set({ state: 'error', error: explain(e, SERVICE_NAME[service]), uploadId, retry: temporary(e) }).catch(() => {});
  } finally { busy.delete(key); }
}

const temporary = (e: unknown) => e instanceof HttpError ? e.status === 429 || e.status >= 500 : !(e instanceof UserError) || e instanceof StillProcessing;

export const uploadAll = (ride: Ride, changed: () => void) =>
  Promise.all(SERVICES.filter(s => ride.uploads[s].state !== 'off').map(s => upload(ride, s, changed)));

/** Also schedule services that were connected after the ride was started */
export function scheduleUploads(ride: Ride) {
  const now = initialUploads(ride.demo);
  for (const s of SERVICES) if (ride.uploads[s].state === 'off') ride.uploads[s] = now[s];
}

/** Retry whatever is pending or has failed temporarily */
export const retryPending = (ride: Ride, changed: () => void) =>
  Promise.all(SERVICES.filter(s => {
    const u = ride.uploads[s];
    return u.state === 'pending' || u.state === 'uploading' || (u.state === 'error' && u.retry !== false);
  }).map(s => upload(ride, s, changed)));
