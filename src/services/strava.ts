import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { http, HttpError, HttpOptions, UserError } from './http';
import { saveSettings, settings } from './settings';

const REDIRECT = 'kurbelwerk://localhost/strava';
const TOKEN_URL = 'https://www.strava.com/oauth/token';
/** Strava stellt die Adresse ab 4.1.2027 um; antwortet die alte nicht mehr, wird die neue verwendet. */
const BASES = ['https://www.strava.com/api/v3', 'https://api-v3.strava.com'];

interface TokenResponse {
  access_token: string; refresh_token: string; expires_at: number;
  athlete?: { firstname?: string; lastname?: string };
}

const store = (t: TokenResponse, athlete?: string) =>
  saveSettings({ strava: { access: t.access_token, refresh: t.refresh_token, expires: t.expires_at, athlete } });

const tokenRequest = (form: Record<string, string>) => http<TokenResponse>(TOKEN_URL, {
  method: 'POST', form: { client_id: settings.stravaId, client_secret: settings.stravaSecret, ...form },
});

export async function startLogin() {
  if (!/^\d+$/.test(settings.stravaId) || !settings.stravaSecret) throw new UserError('Zuerst Client-ID und Client-Secret eintragen.');
  const state = crypto.randomUUID();
  localStorage.setItem('strava-state', state);
  const q = new URLSearchParams({
    client_id: settings.stravaId, redirect_uri: REDIRECT, response_type: 'code',
    approval_prompt: 'auto', scope: 'read,activity:write', state,
  });
  await Browser.open({ url: `https://www.strava.com/oauth/mobile/authorize?${q}` });
}

async function finishLogin(url: string): Promise<boolean> {
  if (!url.startsWith(REDIRECT)) return false;
  const q = new URL(url).searchParams;
  const expected = localStorage.getItem('strava-state');
  if (!expected || q.get('state') !== expected) throw new UserError('Die Strava-Anmeldung passt nicht zu dieser Anfrage. Bitte neu starten.');
  localStorage.removeItem('strava-state');
  void Browser.close().catch(() => {});
  const code = q.get('code');
  if (q.get('error') || !code) throw new UserError('Strava-Anmeldung wurde abgebrochen.');
  if (!(q.get('scope') ?? '').includes('activity:write')) throw new UserError('Strava braucht die Freigabe zum Hochladen von Aktivitäten.');
  const t = await tokenRequest({ code, grant_type: 'authorization_code' });
  store(t, [t.athlete?.firstname, t.athlete?.lastname].filter(Boolean).join(' '));
  return true;
}

export function listenForLogin(done: (error: unknown) => void) {
  const handle = (url: string) => { finishLogin(url).then(ok => { if (ok) done(null); }, done); };
  void App.addListener('appUrlOpen', e => handle(e.url));
}

let refreshing: Promise<string> | null = null;
async function token(): Promise<string> {
  const a = settings.strava;
  if (!a) throw new UserError('Strava ist nicht verbunden.');
  if (a.expires - Date.now() / 1000 > 600) return a.access;
  // Strava tauscht auch das Refresh-Token aus, daher nie zwei Erneuerungen gleichzeitig.
  refreshing ??= tokenRequest({ grant_type: 'refresh_token', refresh_token: a.refresh })
    .then(t => { store(t, a.athlete); return t.access_token; })
    .finally(() => { refreshing = null; });
  return refreshing;
}

async function api<T>(path: string, o: HttpOptions = {}): Promise<T> {
  const headers = { Authorization: `Bearer ${await token()}` };
  try { return await http<T>(BASES[0] + path, { ...o, headers }); } catch (e) {
    if (e instanceof HttpError && (e.status === 404 || e.status === 410)) return http<T>(BASES[1] + path, { ...o, headers });
    throw e;
  }
}

interface Upload { id: number; id_str?: string; error: string | null; activity_id: number | null }
const link = (id: number | string) => `https://www.strava.com/activities/${id}`;

export class StillProcessing extends UserError {}
/** Endgültig abgelehnt: Ein neuer Versuch muss neu hochladen. */
export class StravaRejected extends UserError {}

/**
 * Lädt hoch und wartet auf die Verarbeitung. Die Upload-ID wird sofort gemeldet,
 * damit ein späterer Versuch nur nachfragt und nicht doppelt hochlädt.
 */
export async function uploadToStrava(
  fit: Uint8Array, name: string, externalId: string, uploadId: string | undefined, onId: (id: string) => Promise<void>,
): Promise<string> {
  let id = uploadId;
  if (!id) {
    const u = await api<Upload>('/uploads', {
      method: 'POST',
      parts: [
        { key: 'data_type', value: 'fit' }, { key: 'name', value: name }, { key: 'sport_type', value: 'Ride' },
        { key: 'trainer', value: '1' }, { key: 'external_id', value: externalId },
        { key: 'file', file: fit, fileName: `${externalId}.fit` },
      ],
    });
    id = u.id_str ?? String(u.id);
    await onId(id);
  }
  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 2000));
    const u = await api<Upload>(`/uploads/${id}`);
    if (u.activity_id) return link(u.activity_id);
    if (u.error) {
      const dup = /duplicate of.*?(\d{6,})/i.exec(u.error);
      if (dup) return link(dup[1]);
      throw new StravaRejected(`Strava konnte die Datei nicht verarbeiten: ${u.error.replace(/<[^>]*>/g, '')}`);
    }
  }
  throw new StillProcessing('Strava verarbeitet die Fahrt noch. Der Status wird beim nächsten Versuch abgefragt.');
}
