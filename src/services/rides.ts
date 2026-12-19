import type { Lap, Sample } from '../core/session';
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
  /** Fehler, bei dem ein neuer Versuch ohne Zutun sinnvoll ist (Netz, Überlastung) */
  retry?: boolean;
}

export interface Ride {
  id: string;
  name: string;
  eventId?: number;
  /** Unix-Zeit in Sekunden */
  start: number;
  ftp: number;
  demo: boolean;
  /** false, solange gefahren wird; nach einem Absturz lässt sich die Fahrt so noch abschließen */
  finished: boolean;
  samples: Sample[];
  laps: Lap[];
  /** [Unix-Zeit in s, RR in ms] */
  rr: [number, number][];
  uploads: Record<Service, UploadState>;
}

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

/** Lädt zu einem Dienst hoch. Die Fahrt bleibt lokal gespeichert, bis sie gelöscht wird. */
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

/** Dienste, die seit dem Start der Fahrt verbunden wurden, ebenfalls einplanen */
export function scheduleUploads(ride: Ride) {
  const now = initialUploads(ride.demo);
  for (const s of SERVICES) if (ride.uploads[s].state === 'off') ride.uploads[s] = now[s];
}

/** Offenes und vorübergehend Gescheitertes nachholen */
export const retryPending = (ride: Ride, changed: () => void) =>
  Promise.all(SERVICES.filter(s => {
    const u = ride.uploads[s];
    return u.state === 'pending' || u.state === 'uploading' || (u.state === 'error' && u.retry !== false);
  }).map(s => upload(ride, s, changed)));
